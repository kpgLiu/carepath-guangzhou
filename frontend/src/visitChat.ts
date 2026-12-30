import type { Locale } from "./copy";
import type { CareMode } from "./careTransport";

export type Message = {
  original: string;
  translated: string;
  language: Locale;
  source: CareMode | "phrasebook";
  time: number;
};
export type Chat = { id: number; lines: Message[] };
export type Desk = { selected: number; next: number; chats: Chat[] };
export type Action =
  | { type: "new" | "clearAll" }
  | { type: "select" | "remove"; id: number }
  | { type: "append"; id: number; line: Message };

export const chatLimit = 8;
export const lineLimit = 60;
export const other = (language: Locale): Locale => language === "en" ? "zh-CN" : "en";

// Ambiguous mixed input retains the speaker's selected language.
export function detectLanguage(text: string, current: Locale): Locale {
  const chinese = /[\u3400-\u9fff]/.test(text);
  const english = /[a-z]/i.test(text);
  return english === chinese ? current : chinese ? "zh-CN" : "en";
}

export function emptyDesk(id = 1): Desk {
  return { selected: id, next: id + 1, chats: [{ id, lines: [] }] };
}

// No persistence or URLs. Never recycle an ID while a late response may still arrive.
export function updateDesk(state: Desk, action: Action): Desk {
  switch (action.type) {
    case "new":
      if (state.chats.length >= chatLimit) return state;
      return { selected: state.next, next: state.next + 1, chats: [...state.chats, { id: state.next, lines: [] }] };
    case "clearAll": return emptyDesk(state.next);
    case "select": return state.chats.some(c => c.id === action.id) ? { ...state, selected: action.id } : state;
    case "remove": {
      const chats = state.chats.filter(c => c.id !== action.id);
      if (!chats.length) return emptyDesk(state.next);
      return { ...state, chats, selected: state.selected === action.id ? chats[chats.length - 1].id : state.selected };
    }
    case "append": {
      if (action.id !== state.selected) return state;
      const chats = state.chats.map(c => c.id === action.id && c.lines.length < lineLimit
        ? { ...c, lines: [...c.lines, action.line] } : c);
      return { ...state, chats };
    }
  }
}
