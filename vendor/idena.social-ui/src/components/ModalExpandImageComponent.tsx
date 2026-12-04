import { useEffect, useState } from 'react';
import type { MouseEventLocal } from '../App.exports';
import type { MediaItem } from '../logic/asyncUtils';
import { getMediaKind } from '../logic/media';
import { useObjectUrl } from '../logic/objectUrls';
import { ArrowLeftIcon, ArrowRightIcon } from './icons';

type ModalExpandImageComponentProps = {
    modalExpandImageRef: React.RefObject<{ items: MediaItem[], index: number }>,
};

const pageButtonClassName = 'absolute top-1/2 z-10 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/40 text-white hover:bg-black/60';
const safeInlineImageTypes = new Set(['image/apng', 'image/avif', 'image/gif', 'image/jpeg', 'image/png', 'image/webp']);

function ModalExpandImageComponent(props: ModalExpandImageComponentProps) {

    const {
        modalExpandImageRef,
    } = props;

    const { items, index } = modalExpandImageRef.current;

    // Only pictures expand, so the modal pages through the post's pictures.
    const images = items.filter((item) => getMediaKind(item.file.type) === 'image');
    const [shownIndex, setShownIndex] = useState(() => Math.max(images.indexOf(items[index]), 0));

    const image = images[shownIndex];
    const objectUrl = useObjectUrl(image?.file);
    const imageCount = images.length;
    const imageElement = <img className="block max-h-[90vh] max-w-[90vw] rounded-2xl" src={objectUrl} />;
    let openUrl: string | undefined;
    if (image?.cid) {
        openUrl = `https://ipfs.idena.io/ipfs/${image.cid}`;
    } else if (image && safeInlineImageTypes.has(image.file.type)) {
        openUrl = objectUrl;
    }

    useEffect(() => {
        if (imageCount < 2) {
            return;
        }

        const keyDownHandler = (e: KeyboardEvent) => {
            if (e.key === 'ArrowLeft') setShownIndex((current) => (current + imageCount - 1) % imageCount);
            if (e.key === 'ArrowRight') setShownIndex((current) => (current + 1) % imageCount);
        };

        window.addEventListener('keydown', keyDownHandler);
        return () => window.removeEventListener('keydown', keyDownHandler);
    }, [imageCount]);

    const showOtherHandler = (e: MouseEventLocal, step: number) => {
        e.stopPropagation();
        setShownIndex((current) => (current + imageCount + step) % imageCount);
    };

    return (<>
        {/* SVG and unknown inline blobs must not open as top-level documents. */}
        {openUrl ?
            <a className="block" href={openUrl} target="_blank" rel="noopener noreferrer">{imageElement}</a> :
            imageElement}
        {imageCount > 1 && <>
            <button type="button" aria-label="Previous picture" title="Previous picture" className={`${pageButtonClassName} left-2`} onClick={(e) => showOtherHandler(e, -1)}>
                <ArrowLeftIcon className="size-5" />
            </button>
            <button type="button" aria-label="Next picture" title="Next picture" className={`${pageButtonClassName} right-2`} onClick={(e) => showOtherHandler(e, 1)}>
                <ArrowRightIcon className="size-5" />
            </button>
            <p className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/40 px-2.5 py-0.5 text-[13px] text-white">{`${shownIndex + 1} / ${imageCount}`}</p>
        </>}
    </>);
}

export default ModalExpandImageComponent;
