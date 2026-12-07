import { Node, mergeAttributes } from "@tiptap/core";
import type MarkdownIt from "markdown-it";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    wikiLink: {
      insertWikiLink: (target: string) => ReturnType;
    };
  }
}

export const WikiLinkExtension = Node.create({
  name: "wikiLink",
  inline: true,
  group: "inline",
  atom: true,

  addAttributes() {
    return {
      target: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-wiki-link") || "",
        renderHTML: (attrs) => ({
          "data-wiki-link": (attrs.target as string) || "",
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "button[data-wiki-link]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const target = (node.attrs.target as string) || "";
    return [
      "button",
      mergeAttributes(HTMLAttributes, {
        type: "button",
        "data-wiki-link": target,
        class:
          "ollin-wiki-link inline-flex items-center rounded px-1 py-0.5 text-sm font-medium underline decoration-dotted underline-offset-2 cursor-pointer transition-opacity hover:opacity-80",
        style:
          "color: var(--ollin-accent, #7c3aed); background-color: var(--ollin-surface-muted, #f2ece0);",
      }),
      `[[${target}]]`,
    ];
  },

  addCommands() {
    return {
      insertWikiLink:
        (target: string) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { target },
          }),
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: { write: (text: string) => void },
          node: { attrs: { target?: string } },
        ) {
          state.write(`[[${node.attrs.target || ""}]]`);
        },
        parse: {
          setup(md: MarkdownIt) {
            md.inline.ruler.before("link", "ollin_wiki_link", (state, silent) => {
              if (
                state.src[state.pos] !== "[" ||
                state.src[state.pos + 1] !== "["
              ) {
                return false;
              }

              const start = state.pos + 2;
              const closeIdx = state.src.indexOf("]]", start);
              if (closeIdx < 0 || closeIdx === start) return false;

              const raw = state.src.slice(start, closeIdx);
              if (raw.includes("\n") || raw.includes("[")) return false;

              const pipeIdx = raw.indexOf("|");
              const target = (pipeIdx >= 0 ? raw.slice(0, pipeIdx) : raw).trim();
              if (!target) return false;

              if (!silent) {
                const open = state.push("ollin_wiki_link_open", "button", 1);
                open.attrSet("type", "button");
                open.attrSet("data-wiki-link", target);
                const text = state.push("text", "", 0);
                text.content = `[[${target}]]`;
                state.push("ollin_wiki_link_close", "button", -1);
              }

              state.pos = closeIdx + 2;
              return true;
            });
          },
        },
      },
    };
  },
});
