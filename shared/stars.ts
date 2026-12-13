import type { ConversationRef, StarredMessage, StarRequest } from "./types.ts";

/** 旧版回退会重用消息编号。收藏属于当时那份原文，不能转到同号的新回复。 */
export function matchesStar(star: StarredMessage, ref: ConversationRef, id: string, snapshot?: StarRequest["snapshot"]) {
  return star.conversation.kind === ref.kind && star.conversation.id === ref.id && star.itemId === id &&
    (!snapshot || (star.at === snapshot.at && star.text === snapshot.text));
}
