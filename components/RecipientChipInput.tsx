"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { parseEmailList } from "@/lib/email-sanitizer";

export interface RecipientDirectoryEntry {
  label: string;
  email: string;
  type: string;
}

const SINGLE_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;
const ANGLED_RE = /<([^\s<>@]+@[^\s<>@]+\.[^\s<>@]{2,})>/;
const STRINGIFIED_OBJ_RE = /^\[object\s+[^\]]+\]$/i;

export function commitRecipientText(
  existingChips: unknown,
  rawText: unknown
): { nextChips: string[]; added: string[]; invalidTokens: string[] } {
  const base = parseEmailList(existingChips);
  const seen = new Set(base.map((e) => e.toLowerCase()));
  const added: string[] = [];
  const invalidTokens: string[] = [];

  if (typeof rawText === "string") {
    const tokens = rawText
      .split(/[,;\n\r]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    for (const token of tokens) {
      if (STRINGIFIED_OBJ_RE.test(token)) continue;
      const angled = token.match(ANGLED_RE);
      const candidate = (angled ? angled[1] : token).trim().replace(/^["']|["']$/g, "");
      if (SINGLE_EMAIL_RE.test(candidate)) {
        const key = candidate.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          base.push(candidate);
          added.push(candidate);
        }
      } else {
        // Also try space-separated tokens in case user pasted space-separated addresses
        const subTokens = candidate.split(/\s+/).filter(Boolean);
        if (subTokens.length > 1 && subTokens.every((s) => SINGLE_EMAIL_RE.test(s))) {
          for (const sub of subTokens) {
            const key = sub.toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              base.push(sub);
              added.push(sub);
            }
          }
        } else {
          invalidTokens.push(token);
        }
      }
    }
  } else if (rawText !== null && rawText !== undefined) {
    for (const em of parseEmailList(rawText)) {
      const key = em.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        base.push(em);
        added.push(em);
      }
    }
  }

  return { nextChips: base, added, invalidTokens };
}

interface RecipientChipInputProps {
  fieldLabel: string;
  fieldTestId?: string;
  chips: string[];
  inputValue: string;
  onChipsChange: (nextChips: string[]) => void;
  onInputChange: (nextText: string) => void;
  placeholder?: string;
  isDark?: boolean;
  directory?: RecipientDirectoryEntry[];
  onFetchSuggestions?: (query: string, signal: AbortSignal) => Promise<RecipientDirectoryEntry[]>;
  rightActions?: React.ReactNode;
}

export function RecipientChipInput({
  fieldLabel,
  fieldTestId,
  chips,
  inputValue,
  onChipsChange,
  onInputChange,
  placeholder = "Type email & press Enter",
  isDark = false,
  directory = [],
  onFetchSuggestions,
  rightActions,
}: RecipientChipInputProps) {
  const [errorHint, setErrorHint] = useState<string>("");
  const [focused, setFocused] = useState(false);
  const [remoteSuggestions, setRemoteSuggestions] = useState<RecipientDirectoryEntry[]>([]);
  const [activeIdx, setActiveIdx] = useState<number>(-1);
  const [dropdownRect, setDropdownRect] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    openUp: boolean;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const anchorWrapRef = useRef<HTMLDivElement | null>(null);
  const selectingRef = useRef(false);
  const fetchSuggestionsRef = useRef(onFetchSuggestions);
  fetchSuggestionsRef.current = onFetchSuggestions;

  useEffect(() => {
    const fetcher = fetchSuggestionsRef.current;
    if (!focused || !fetcher) return;
    const q = inputValue.trim();
    if (q.length < 1) {
      setRemoteSuggestions([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetchSuggestionsRef.current?.(q, controller.signal);
        if (!controller.signal.aborted && Array.isArray(res)) {
          setRemoteSuggestions(res);
          setActiveIdx(-1);
        }
      } catch {}
    }, 120);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [focused, inputValue]);

  const safeChips = useMemo(() => parseEmailList(chips), [chips]);

  const suggestions = useMemo(() => {
    const q = inputValue.trim().toLowerCase();
    if (!focused || q.length < 1) return [];
    const existingSet = new Set(safeChips.map((e) => e.toLowerCase()));
    const combined = new Map<string, RecipientDirectoryEntry>();
    for (const d of remoteSuggestions) {
      const k = d.email.toLowerCase();
      if (!existingSet.has(k) && !combined.has(k)) combined.set(k, d);
    }
    for (const d of directory) {
      const k = d.email.toLowerCase();
      if (!existingSet.has(k) && !combined.has(k) && (d.label.toLowerCase().includes(q) || k.includes(q))) {
        combined.set(k, d);
      }
    }
    return Array.from(combined.values()).slice(0, 10);
  }, [directory, remoteSuggestions, focused, inputValue, safeChips]);

  const updateDropdownPosition = useCallback(() => {
    if (typeof window === "undefined") return;
    const anchor = inputRef.current || anchorWrapRef.current;
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(Math.max(r.width, 280), vw - 20);
    const left = Math.max(10, Math.min(r.left, vw - width - 10));
    const spaceBelow = vh - r.bottom - 12;
    const spaceAbove = r.top - 12;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(140, Math.min(260, openUp ? spaceAbove : spaceBelow));
    setDropdownRect({
      top: openUp ? Math.max(8, r.top - 4) : Math.min(vh - 20, r.bottom + 4),
      left,
      width,
      maxHeight,
      openUp,
    });
  }, []);

  useEffect(() => {
    if (!focused || suggestions.length === 0) {
      setDropdownRect(null);
      return;
    }
    updateDropdownPosition();
    window.addEventListener("scroll", updateDropdownPosition, true);
    window.addEventListener("resize", updateDropdownPosition, { passive: true });
    return () => {
      window.removeEventListener("scroll", updateDropdownPosition, true);
      window.removeEventListener("resize", updateDropdownPosition);
    };
  }, [focused, suggestions.length, updateDropdownPosition]);

  const selectSuggestion = useCallback(
    (entry: RecipientDirectoryEntry) => {
      selectingRef.current = true;
      const { nextChips } = commitRecipientText(safeChips, entry.email);
      onChipsChange(nextChips);
      onInputChange("");
      setActiveIdx(-1);
      setErrorHint("");
      setTimeout(() => {
        selectingRef.current = false;
        inputRef.current?.focus();
      }, 20);
    },
    [safeChips, onChipsChange, onInputChange]
  );

  const tryCommit = (textToCommit: string) => {
    const trimmed = textToCommit.trim();
    if (!trimmed) {
      setErrorHint("");
      return true;
    }
    const { nextChips, invalidTokens } = commitRecipientText(safeChips, trimmed);
    onChipsChange(nextChips);
    if (invalidTokens.length > 0) {
      onInputChange(invalidTokens.join(", "));
      setErrorHint(`Invalid email: ${invalidTokens[0]}`);
      return false;
    }
    onInputChange("");
    setErrorHint("");
    return true;
  };

  return (
    <div
      className="px-3 py-2 text-xs relative"
      data-testid={fieldTestId}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span
          className="w-10 sm:w-14 shrink-0 font-semibold opacity-65 cursor-text"
          onClick={() => inputRef.current?.focus()}
        >
          {fieldLabel}
        </span>

        <div
          ref={anchorWrapRef}
          className="flex-1 flex flex-wrap items-center gap-1.5 min-w-[155px]"
          onClick={() => inputRef.current?.focus()}
        >
          {safeChips.map((em) => (
            <span
              key={em}
              title={em}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F4F4F5] dark:bg-[#202023] border border-[#D4D4D8] dark:border-[#38383D] text-[#18181B] dark:text-[#E4E4E7] text-[11px] font-medium max-w-[210px] sm:max-w-[280px]"
            >
              <span className="truncate">{em}</span>
              <button
                type="button"
                aria-label={`Remove ${em}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onChipsChange(safeChips.filter((x) => x.toLowerCase() !== em.toLowerCase()));
                }}
                className="hover:opacity-75 cursor-pointer shrink-0 p-0.5 -mr-0.5"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}

          <div className="relative flex-1 min-w-[110px] sm:min-w-[160px] max-w-full">
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              aria-label={`${fieldLabel} recipients`}
              aria-autocomplete="list"
              onFocus={() => setFocused(true)}
              onBlur={() => {
                // Delay so pointer/touch suggestion selection commits cleanly before blur
                setTimeout(() => {
                  if (selectingRef.current) return;
                  setFocused(false);
                  if (inputValue.trim()) {
                    tryCommit(inputValue);
                  } else {
                    setErrorHint("");
                  }
                }, 170);
              }}
              onChange={(e) => {
                const val = e.target.value;
                if (errorHint) setErrorHint("");
                if (/[,\n;]/.test(val)) {
                  tryCommit(val);
                } else {
                  onInputChange(val);
                }
              }}
              onKeyDown={(e) => {
                if (suggestions.length > 0 && e.key === "ArrowDown") {
                  e.preventDefault();
                  setActiveIdx((prev) => (prev + 1) % suggestions.length);
                } else if (suggestions.length > 0 && e.key === "ArrowUp") {
                  e.preventDefault();
                  setActiveIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
                } else if (suggestions.length > 0 && e.key === "Escape") {
                  setFocused(false);
                  setActiveIdx(-1);
                } else if (suggestions.length > 0 && activeIdx >= 0 && (e.key === "Enter" || e.key === "Tab")) {
                  e.preventDefault();
                  const chosen = suggestions[activeIdx];
                  if (chosen) {
                    const { nextChips } = commitRecipientText(safeChips, chosen.email);
                    onChipsChange(nextChips);
                    onInputChange("");
                    setActiveIdx(-1);
                    setErrorHint("");
                  }
                } else if ((e.key === "Enter" || e.key === "," || e.key === ";") && inputValue.trim()) {
                  e.preventDefault();
                  tryCommit(inputValue);
                } else if (e.key === "Tab" && inputValue.trim()) {
                  e.preventDefault();
                  tryCommit(inputValue);
                } else if (e.key === "Backspace" && !inputValue && safeChips.length > 0) {
                  e.preventDefault();
                  onChipsChange(safeChips.slice(0, -1));
                }
              }}
              onPaste={(e) => {
                const text = e.clipboardData.getData("text");
                if (text && (text.includes(",") || text.includes(";") || text.includes("\n") || text.includes("<"))) {
                  e.preventDefault();
                  tryCommit(text);
                }
              }}
              placeholder={safeChips.length === 0 ? placeholder : "Add another..."}
              className="w-full min-w-0 bg-transparent focus:outline-none text-xs py-1"
            />

            {suggestions.length > 0 &&
              dropdownRect &&
              typeof document !== "undefined" &&
              createPortal(
                <div
                  role="listbox"
                  aria-label={`${fieldLabel} suggestions`}
                  style={{
                    position: "fixed",
                    top: dropdownRect.top,
                    left: dropdownRect.left,
                    width: dropdownRect.width,
                    maxHeight: dropdownRect.maxHeight,
                    transform: dropdownRect.openUp ? "translateY(-100%)" : undefined,
                    zIndex: 9999,
                  }}
                  className={`overflow-y-auto overscroll-contain rounded-lg border shadow-2xl p-1 space-y-0.5 ${
                    isDark ? "bg-[#121216] border-[#363636] text-[#F5F5F5]" : "bg-[#FFFFFF] border-[#DADADA] text-[#080808]"
                  }`}
                >
                  {suggestions.map((s, sIdx) => (
                    <button
                      key={s.email}
                      type="button"
                      role="option"
                      aria-selected={sIdx === activeIdx}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        selectSuggestion(s);
                      }}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!selectingRef.current) selectSuggestion(s);
                      }}
                      className={`w-full text-left px-2.5 py-2 sm:py-1.5 rounded text-[12px] sm:text-[11px] flex items-center justify-between gap-2 cursor-pointer touch-manipulation ${
                        sIdx === activeIdx
                          ? isDark ? "bg-[#25252B]" : "bg-[#E4E4E7]"
                          : isDark ? "hover:bg-[#1E1E1E]" : "hover:bg-[#F4F4F5]"
                      }`}
                    >
                      <span className="truncate font-medium">{s.label}</span>
                      <span className="text-[10px] opacity-60 shrink-0">{s.type}</span>
                    </button>
                  ))}
                </div>,
                document.body
              )}
          </div>
        </div>

        {rightActions && <div className="flex items-center gap-2 shrink-0 ml-auto">{rightActions}</div>}
      </div>

      {errorHint && (
        <div className="pl-12 sm:pl-16 pt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
          {errorHint}
        </div>
      )}
    </div>
  );
}
