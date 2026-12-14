import { typedMembers, type BlockLanguage, type TypedMember } from "./typescript-completions";

export type TypedMembersRequest = { id: number; text: string; offset: number; language: BlockLanguage };
export type TypedMembersAnswer = { id: number; members: TypedMember[] };

self.onmessage = (event: MessageEvent<TypedMembersRequest>) => {
  const { id, text, offset, language } = event.data;
  let members: TypedMember[] = [];
  try {
    members = typedMembers(text, offset, language);
  } catch {
    // A block half typed can trip the compiler; no suggestion is the answer.
  }
  self.postMessage({ id, members } satisfies TypedMembersAnswer);
};
