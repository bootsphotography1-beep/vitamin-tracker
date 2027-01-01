import { createContext, useContext } from "react";

export const FoundingNoticeContext = createContext<(() => void) | null>(null);
export const useFoundingNotice = () => useContext(FoundingNoticeContext);
