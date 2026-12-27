"use client";

// Reference mention editor for the Image Studio prompt bar. Wraps the shared
// PromptTextarea with two additions:
//  1. a popup that opens when the user types "@" and lists the uploaded
//     references (thumbnail, number, label) — picking one inserts @imageN;
//  2. a mirrored overlay behind the textarea that paints @imageN tokens in the
//     brand color, the way mention editors render on most platforms.

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { PromptTextarea } from "./prompt/PromptComposer.jsx";

const TOKEN_RE = /@image\s*_?\s*\d{0,2}/gi;

function mentionState(text, caretIndex) {
  const before = text.slice(0, caretIndex);
  const match = before.match(/(^|\s)@([a-z]*)$/i);
  if (!match) return null;
  return { tokenStart: caretIndex - match[2].length - 1, query: match[2].toLowerCase() };
}

export const ReferenceMentionTextarea = forwardRef(function ReferenceMentionTextarea(
  {
    value,
    onValueChange,
    referenceItems = [], // [{ url, label, number }]
    maxHeightMobile = 150,
    maxHeightDesktop = 250,
    emptyLabel = "No reference yet",
    ...props
  },
  forwardedRef,
) {
  const textareaRef = useRef(null);
  const overlayRef = useRef(null);
  const [mention, setMention] = useState(null); // { tokenStart, query }
  const [activeIdx, setActiveIdx] = useState(0);

  useImperativeHandle(forwardedRef, () => textareaRef.current);

  const candidates = referenceItems.filter((item) => {
    if (!mention) return false;
    const needle = mention.query.replace(/[^a-z0-9]/gi, "");
    if (!needle) return true;
    const label = String(item.label || "").toLowerCase();
    return `image${item.number}`.includes(needle) || label.includes(needle);
  });

  useEffect(() => {
    setActiveIdx(0);
  }, [mention?.tokenStart, mention?.query]);

  const refreshMention = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    setMention(mentionState(el.value, el.selectionStart));
  }, []);

  const insertMention = useCallback(
    (item) => {
      const el = textareaRef.current;
      if (!el || !mention) return;
      const token = `@image${item.number} `;
      const next = `${el.value.slice(0, mention.tokenStart)}${token}${el.value.slice(el.selectionStart)}`;
      onValueChange(next);
      setMention(null);
      requestAnimationFrame(() => {
        el.focus();
        const caret = mention.tokenStart + token.length;
        el.setSelectionRange(caret, caret);
      });
    },
    [mention, onValueChange],
  );

  const handleKeyDown = (event) => {
    if (!mention || candidates.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIdx((idx) => (idx + 1) % candidates.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIdx((idx) => (idx - 1 + candidates.length) % candidates.length);
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      insertMention(candidates[activeIdx] || candidates[0]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setMention(null);
    }
  };

  const syncScroll = useCallback(() => {
    if (overlayRef.current && textareaRef.current) {
      overlayRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  }, []);

  const highlighted = useCallback(() => {
    const text = String(value || "");
    const parts = [];
    let last = 0;
    for (const match of text.matchAll(TOKEN_RE)) {
      const start = match.index;
      if (start > last) parts.push({ text: text.slice(last, start), token: false });
      parts.push({ text: match[0], token: true });
      last = start + match[0].length;
    }
    if (last < text.length) parts.push({ text: text.slice(last), token: false });
    return parts;
  }, [value]);

  const overlayVisible = highlighted().some((part) => part.token);

  return (
    <div className="relative w-full">
      {/* Mirror overlay: paints the @imageN tokens; textarea text stays transparent */}
      {overlayVisible && (
        <div
          ref={overlayRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 text-sm leading-relaxed pt-1 px-2 whitespace-pre-wrap break-words overflow-hidden"
        >
          {highlighted().map((part, i) =>
            part.token ? (
              <span
                key={i}
                className="text-[#22d3ee] font-semibold bg-[#22d3ee]/10 rounded px-0.5"
              >
                {part.text}
              </span>
            ) : (
              <span key={i} className="text-transparent">
                {part.text}
              </span>
            ),
          )}
        </div>
      )}

      <PromptTextarea
        {...props}
        ref={textareaRef}
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value);
          refreshMention();
        }}
        onKeyUp={refreshMention}
        onClick={refreshMention}
        onKeyDown={handleKeyDown}
        onScroll={syncScroll}
        className="caret-white px-2"
        style={{ color: overlayVisible ? "transparent" : undefined }}
        maxHeightMobile={maxHeightMobile}
        maxHeightDesktop={maxHeightDesktop}
      />

      {/* Mention popup */}
      {mention && (
        <div className="absolute bottom-[calc(100%+8px)] left-0 z-50 min-w-[220px] max-h-56 overflow-y-auto custom-scrollbar rounded-xl border border-white/10 bg-[#121216]/95 backdrop-blur-xl p-1.5 shadow-[0_10px_40px_rgba(0,0,0,0.8)]">
          {candidates.length === 0 ? (
            <p className="px-2 py-2 text-xs text-white/40">{emptyLabel}</p>
          ) : (
            candidates.map((item, idx) => (
              <button
                type="button"
                key={`${item.number}-${item.url}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertMention(item);
                }}
                onMouseEnter={() => setActiveIdx(idx)}
                className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-left transition-colors ${
                  idx === activeIdx ? "bg-[#22d3ee]/15" : "hover:bg-white/5"
                }`}
              >
                <img
                  src={item.url}
                  alt=""
                  className="w-9 h-9 rounded-md object-cover border border-white/10 shrink-0"
                />
                <span className="text-xs text-[#22d3ee] font-semibold">{"@image" + item.number}</span>
                <span className="text-xs text-white/50 truncate">
                  {item.label || "—"}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
});
