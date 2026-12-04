import { createContext, useContext, type RefObject } from 'react';
import type { Post, Poster, RpcClient } from './logic/asyncUtils';
import type { ModerationRequest } from './App.exports';
import type { ModeratorRole } from './logic/moderation';

// The desktop app retains its routed page props. Moderation views share only
// the state they need through this context.
export type AppContextValue = {
    postersAddress: string;
    postsRef: RefObject<Record<string, Post>>;
    postersRef: RefObject<Record<string, Poster>>;
    replyPostsTreeRef: RefObject<Record<string, string>>;
    deOrphanedReplyPostsTreeRef: RefObject<Record<string, string>>;
    rpcClientRef: RefObject<RpcClient | undefined>;
    findPostsWithRef: RefObject<string>;
    indexerApiUrlRef: RefObject<string>;
    moderatorRole: ModeratorRole | undefined;
    moderatorVerified: boolean;
    revealedPostIdsRef: RefObject<Set<string>>;
    handleOpenModerationSheet: (event: React.MouseEvent<HTMLElement> | undefined, request: ModerationRequest) => void;
    handleOpenVerifyModal: () => void;
    revealPostHandler: (postId: string) => Promise<void>;
    concealPostHandler: (postId: string) => void;
    getProfileActivityPostIds: (address: string) => string[];
    reportsSeenHandler: () => void;
};

export const AppContext = createContext<AppContextValue | null>(null);

export const useAppContext = () => {
    const value = useContext(AppContext);
    if (!value) throw new Error('useAppContext must be used inside <AppContext>');
    return value;
};
