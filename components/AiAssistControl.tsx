"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BriefcaseBusiness,
  Check,
  Copy,
  Languages,
  Loader2,
  Maximize2,
  MessageSquareReply,
  Minimize2,
  RefreshCw,
  Sparkles,
  SpellCheck,
  Undo2,
  WandSparkles,
  X,
} from "lucide-react";
import type { AiSafeContextData, AiWriteContextType, AiWriteMode } from "../lib/ai-writer";
import { notify } from "../lib/notify";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

interface AiAssistControlProps {
  theme: "dark" | "light";
  contextType: AiWriteContextType;
  draftText: string;
  onApply: (nextText: string, mode: "replace" | "insert") => void;
  contextData?: AiSafeContextData;
  onApplySubject?: (subject: string) => void;
  showTranslateQuick?: boolean;
  showUndoQuick?: boolean;
  disabled?: boolean;
  size?: "sm" | "md";
  testId?: string;
}

interface PreviewState {
  mode: AiWriteMode;
  originalText: string;
  improvedText: string;
  providerUsed: string;
  isGenerative: boolean;
  providerNotice?: string;
  fallbackReason?: string;
  redactedCount: number;
  isSubject?: boolean;
}

export default function AiAssistControl({
  theme,
  contextType,
  draftText,
  onApply,
  contextData,
  onApplySubject,
  showTranslateQuick = false,
  showUndoQuick = true,
  disabled = false,
  size = "sm",
  testId = "awrite-ai-trigger",
}: AiAssistControlProps) {
  const isDark = theme === "dark";
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAlignRight, setMenuAlignRight] = useState(true);
  const [promptModalOpen, setPromptModalOpen] = useState(false);
  const [instructionInput, setInstructionInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [editedResult, setEditedResult] = useState("");
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const runAi = useCallback(
    async (mode: AiWriteMode, extraInstructions?: string) => {
      if (loading) return;
      setMenuOpen(false);
      const sourceText = String(draftText || "").trim();
      const canRunEmpty =
        mode === "generate" ||
        mode === "followup" ||
        mode === "smart_reply" ||
        mode === "subject" ||
        mode === "marketing";
      if (!sourceText && !canRunEmpty && !extraInstructions) {
        notify.warning("Enter draft text first, or use Generate from Instructions.");
        return;
      }

      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const mySeq = ++reqSeqRef.current;
      setLoading(true);

      try {
        const res = await fetch("/api/ai/write", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ctrl.signal,
          body: JSON.stringify({
            mode,
            contextType,
            text: sourceText,
            contextData: {
              ...(contextData || {}),
              ...(extraInstructions ? { instructions: extraInstructions } : {}),
            },
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (ctrl.signal.aborted || mySeq !== reqSeqRef.current) return;

        if (!res.ok) {
          notify.error(json?.error || "aWrite AI could not process this request.");
          return;
        }

        const outText = String(json.improvedText || "").trim();
        setEditedResult(outText);
        setPreview({
          mode,
          originalText: sourceText,
          improvedText: outText,
          providerUsed: String(json.providerUsed || "local_b2b_engine"),
          isGenerative: Boolean(json.isGenerative),
          providerNotice: json.providerNotice,
          fallbackReason: json.fallbackReason,
          redactedCount: Number(json.redactedCount || 0),
          isSubject: mode === "subject",
        });
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          notify.error("Network error contacting aWrite AI.");
        }
      } finally {
        if (mySeq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [loading, draftText, contextType, contextData]
  );

  const handleCancelLoading = () => {
    abortRef.current?.abort();
    setLoading(false);
    notify.info("AI request cancelled.");
  };

  const handleCommitResult = (applyKind: "replace" | "insert") => {
    if (!preview) return;
    const textToApply = editedResult.trim();
    if (!textToApply) return;

    if (preview.isSubject && onApplySubject) {
      onApplySubject(textToApply);
      notify.success("Subject line applied.");
      setPreview(null);
      return;
    }

    setUndoStack((prev) => [...prev.slice(-4), draftText]);
    onApply(textToApply, applyKind);
    notify.success(applyKind === "insert" ? "Inserted AI text into draft." : "Draft updated with AI suggestion.");
    setPreview(null);
  };

  const handleUndoLast = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    onApply(previous, "replace");
    notify.info("Reverted to pre-AI draft.");
  };

  const handleCopyPreview = () => {
    if (!editedResult.trim() || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(editedResult.trim());
    notify.success("AI result copied.");
  };

  const btnSizeCls =
    size === "md"
      ? "h-9 w-9 sm:h-8 sm:w-8 rounded-[8px]"
      : "h-8 w-8 sm:h-7 sm:w-7 rounded-[7px]";
  const baseBtnCls = `${btnSizeCls} border inline-flex items-center justify-center cursor-pointer transition-colors disabled:opacity-45 shrink-0 ${
    isDark
      ? "border-white/15 bg-[#16161B] hover:bg-white/12 text-[#F5F5F5]"
      : "border-black/15 bg-white hover:bg-black/5 text-[#080808]"
  }`;

  const menuItemCls = `w-full px-2.5 py-2 sm:py-1.5 rounded-[7px] text-left text-[12px] flex items-center gap-2 cursor-pointer ${
    isDark ? "hover:bg-white/10 text-[#F5F5F5]" : "hover:bg-black/5 text-[#080808]"
  }`;

  const showMarketingAction = contextType === "mail_campaign" || contextType === "whatsapp_marketing";
  const showFollowupAction =
    contextType === "customer_followup" ||
    contextType === "vendor_followup" ||
    contextType === "payment_reminder" ||
    contextType.startsWith("whatsapp_") ||
    contextType.startsWith("mail_");
  const showSmartReply = Boolean(contextData?.replySnippet) || contextType === "mail_reply";

  return (
    <div ref={containerRef} className="relative inline-flex items-center gap-1 shrink-0">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-testid={testId}
            aria-label="aWrite AI Assistant"
            aria-expanded={menuOpen}
            disabled={disabled}
            onClick={() => {
              if (loading) {
                handleCancelLoading();
              } else {
                if (!menuOpen && containerRef.current && typeof window !== "undefined") {
                  const rect = containerRef.current.getBoundingClientRect();
                  setMenuAlignRight(rect.left > window.innerWidth / 2);
                }
                setMenuOpen((v) => !v);
              }
            }}
            className={baseBtnCls}
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent>{loading ? "Cancel AI request" : "aWrite AI Assistant"}</TooltipContent>
      </Tooltip>

      {showTranslateQuick && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Translate to Professional English"
              disabled={disabled || loading}
              onClick={() => void runAi("translate_en")}
              className={baseBtnCls}
            >
              <Languages className="w-3.5 h-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>Translate to English</TooltipContent>
        </Tooltip>
      )}

      {showUndoQuick && undoStack.length > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Undo last AI edit"
              data-testid={`${testId}-undo`}
              onClick={handleUndoLast}
              className={baseBtnCls}
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>Undo AI Changes</TooltipContent>
        </Tooltip>
      )}

      {/* Responsive Action Menu (bottom-sheet on mobile, popover on desktop) */}
      {menuOpen && (
        <>
          <div
            className="fixed inset-0 z-[130] bg-black/35 sm:hidden"
            onClick={() => setMenuOpen(false)}
          />
          <div
            data-testid="awrite-ai-menu"
            className={`fixed inset-x-3 bottom-3 z-[135] max-h-[75vh] overflow-y-auto rounded-[14px] border p-2 shadow-2xl sm:absolute sm:inset-x-auto sm:bottom-full sm:mb-1.5 sm:w-64 sm:max-h-[420px] ${
              menuAlignRight ? "sm:right-0" : "sm:left-0"
            } ${
              isDark
                ? "bg-[#121216]/98 border-white/15 text-[#F5F5F5] backdrop-blur-xl"
                : "bg-white/98 border-black/15 text-[#080808] backdrop-blur-xl"
            }`}
          >
            <div className="px-2 py-1 mb-1 border-b border-black/10 dark:border-white/10 flex items-center justify-between">
              <span className="text-[11px] font-semibold inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> aWrite AI
              </span>
              <button
                type="button"
                aria-label="Close AI menu"
                onClick={() => setMenuOpen(false)}
                className="sm:hidden p-1 opacity-70"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-0.5">
              <button type="button" data-testid="awrite-ai-action-polish" onClick={() => void runAi("polish")} className={menuItemCls}>
                <Sparkles className="w-3.5 h-3.5 shrink-0" /> Polish Writing
              </button>
              <button type="button" data-testid="awrite-ai-action-grammar" onClick={() => void runAi("grammar")} className={menuItemCls}>
                <SpellCheck className="w-3.5 h-3.5 shrink-0" /> Fix Grammar &amp; Spelling
              </button>
              <button type="button" data-testid="awrite-ai-action-professional" onClick={() => void runAi("professional")} className={menuItemCls}>
                <BriefcaseBusiness className="w-3.5 h-3.5 shrink-0" /> Make Professional
              </button>

              <div className="grid grid-cols-2 gap-1 px-1 py-1">
                {(
                  [
                    ["formal", "Formal"],
                    ["polite", "Polite"],
                    ["friendly", "Friendly"],
                    ["firm", "Firm"],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => void runAi(m)}
                    className={`h-7 px-2 rounded-[6px] border text-[11px] font-medium cursor-pointer ${
                      isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button type="button" onClick={() => void runAi("shorten")} className={menuItemCls}>
                <Minimize2 className="w-3.5 h-3.5 shrink-0" /> Shorten Message
              </button>
              <button type="button" onClick={() => void runAi("expand")} className={menuItemCls}>
                <Maximize2 className="w-3.5 h-3.5 shrink-0" /> Expand Message
              </button>

              <div className="pt-1 mt-1 border-t border-black/10 dark:border-white/10">
                <div className="px-2 py-0.5 text-[10px] font-semibold uppercase opacity-55 flex items-center gap-1">
                  <Languages className="w-3 h-3" /> Translate
                </div>
                <div className="grid grid-cols-3 gap-1 px-1 py-1">
                  <button
                    type="button"
                    onClick={() => void runAi("translate_en")}
                    className={`h-7 rounded-[6px] border text-[11px] font-medium cursor-pointer ${
                      isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
                    }`}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    onClick={() => void runAi("translate_mr")}
                    className={`h-7 rounded-[6px] border text-[11px] font-medium cursor-pointer ${
                      isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
                    }`}
                  >
                    मराठी
                  </button>
                  <button
                    type="button"
                    onClick={() => void runAi("translate_hi")}
                    className={`h-7 rounded-[6px] border text-[11px] font-medium cursor-pointer ${
                      isDark ? "border-white/12 hover:bg-white/10" : "border-black/10 hover:bg-black/5"
                    }`}
                  >
                    हिंदी
                  </button>
                </div>
              </div>

              <div className="pt-1 mt-1 border-t border-black/10 dark:border-white/10 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setPromptModalOpen(true);
                  }}
                  className={menuItemCls}
                >
                  <WandSparkles className="w-3.5 h-3.5 shrink-0" /> Generate from Instructions
                </button>
                {showSmartReply && (
                  <button type="button" onClick={() => void runAi("smart_reply")} className={menuItemCls}>
                    <MessageSquareReply className="w-3.5 h-3.5 shrink-0" /> Smart Reply
                  </button>
                )}
                {onApplySubject && (
                  <button type="button" onClick={() => void runAi("subject")} className={menuItemCls}>
                    <Sparkles className="w-3.5 h-3.5 shrink-0" /> Generate Subject Line
                  </button>
                )}
                {showMarketingAction && (
                  <button type="button" onClick={() => void runAi("marketing")} className={menuItemCls}>
                    <WandSparkles className="w-3.5 h-3.5 shrink-0" /> Generate Marketing Copy
                  </button>
                )}
                {showFollowupAction && (
                  <button type="button" onClick={() => void runAi("followup")} className={menuItemCls}>
                    <MessageSquareReply className="w-3.5 h-3.5 shrink-0" /> Generate Follow-up
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Generate from Instructions mini dialog */}
      {promptModalOpen && (
        <div
          className="fixed inset-0 z-[140] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
          onClick={() => setPromptModalOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const ins = instructionInput.trim();
              if (!ins) return;
              setPromptModalOpen(false);
              setInstructionInput("");
              void runAi("generate", ins);
            }}
            className={`aven-liquid-glass w-full max-w-md rounded-[14px] border p-4 space-y-3 shadow-2xl ${
              isDark ? "border-white/15 bg-[#121216]/95 text-[#F5F5F5]" : "border-black/15 bg-white/95 text-[#080808]"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="text-[13.5px] font-semibold inline-flex items-center gap-1.5">
                <WandSparkles className="w-4 h-4" /> Generate Message from Instructions
              </div>
              <button
                type="button"
                aria-label="Close instructions dialog"
                onClick={() => setPromptModalOpen(false)}
                className="h-7 w-7 rounded-[7px] border border-black/15 dark:border-white/15 flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <textarea
              required
              rows={3}
              autoFocus
              value={instructionInput}
              onChange={(e) => setInstructionInput(e.target.value)}
              placeholder="e.g., Ask client to review shared quotation and confirm technical clearance by Friday..."
              className={`w-full p-2.5 rounded-[9px] border text-[12.5px] outline-none ${
                isDark ? "bg-[#18181D] border-white/15 text-white" : "bg-white border-black/15 text-[#080808]"
              }`}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPromptModalOpen(false)}
                className="h-8 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[12px] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!instructionInput.trim() || loading}
                className={`h-8 px-3.5 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" /> Generate
              </button>
            </div>
          </form>
        </div>
      )}

      {/* AI Result Preview Modal / Bottom Sheet */}
      {preview && (
        <div
          data-testid="awrite-ai-preview-dialog"
          className="fixed inset-0 z-[145] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4"
          onClick={() => setPreview(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`aven-liquid-glass w-full max-w-2xl rounded-[16px] border shadow-2xl overflow-hidden flex flex-col max-h-[88vh] ${
              isDark ? "border-white/15 bg-[#121216]/98 text-[#F5F5F5]" : "border-black/15 bg-white/98 text-[#080808]"
            }`}
          >
            <div className="px-4 py-3 border-b border-black/10 dark:border-white/10 flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-2">
                <Sparkles className="w-4 h-4 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold truncate">
                    aWrite AI Preview ({preview.mode.replace("_", " ")})
                  </div>
                  <div className="text-[10.5px] opacity-65 truncate">
                    {preview.isGenerative
                      ? `Generative AI (${preview.providerUsed})`
                      : `Local B2B Engine${preview.fallbackReason ? ` · ${preview.fallbackReason}` : " · External generative provider unavailable"}`}
                    {preview.redactedCount > 0 ? ` · ${preview.redactedCount} sensitive token(s) protected` : ""}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Regenerate AI result"
                      disabled={loading}
                      onClick={() => void runAi(preview.mode)}
                      className={baseBtnCls}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Regenerate</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Copy AI result"
                      onClick={handleCopyPreview}
                      className={baseBtnCls}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Copy Result</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Close AI preview"
                      onClick={() => setPreview(null)}
                      className={baseBtnCls}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Close</TooltipContent>
                </Tooltip>
              </div>
            </div>

            {preview.providerNotice && (
              <div className="px-4 py-1.5 text-[11px] border-b border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.03] opacity-75">
                {preview.providerNotice}
              </div>
            )}

            <div className="p-4 overflow-y-auto space-y-3">
              {preview.originalText && (
                <div className={`p-2.5 rounded-[10px] border text-[11.5px] ${
                  isDark ? "border-white/10 bg-white/[0.03]" : "border-black/10 bg-black/[0.02]"
                }`}>
                  <div className="text-[10px] font-semibold uppercase opacity-55 mb-1">Original Draft</div>
                  <div className="whitespace-pre-wrap opacity-80 max-h-28 overflow-y-auto">{preview.originalText}</div>
                </div>
              )}
              <div>
                <div className="text-[10.5px] font-semibold uppercase opacity-65 mb-1">
                  {preview.isSubject ? "Suggested Subject Line (Editable)" : "AI Result (Editable — Review before applying)"}
                </div>
                <textarea
                  rows={preview.isSubject ? 2 : 6}
                  value={editedResult}
                  onChange={(e) => setEditedResult(e.target.value)}
                  data-testid="awrite-ai-result-textarea"
                  className={`w-full p-3 rounded-[10px] border text-[12.5px] leading-relaxed outline-none ${
                    isDark ? "bg-[#18181D] border-white/20 text-white" : "bg-white border-black/20 text-[#080808]"
                  }`}
                />
              </div>
            </div>

            <div className="px-4 py-3 border-t border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="h-9 sm:h-8 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[12px] inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" /> Close
              </button>
              <div className="flex items-center gap-2">
                {!preview.isSubject && preview.originalText && (
                  <button
                    type="button"
                    onClick={() => handleCommitResult("insert")}
                    className="h-9 sm:h-8 px-3 rounded-[8px] border border-black/15 dark:border-white/15 text-[12px] font-medium cursor-pointer"
                  >
                    Insert into Draft
                  </button>
                )}
                <button
                  type="button"
                  data-testid="awrite-ai-apply-btn"
                  onClick={() => handleCommitResult("replace")}
                  className={`h-9 sm:h-8 px-3.5 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                    isDark ? "bg-white text-[#080808]" : "bg-[#080808] text-white"
                  }`}
                >
                  <Check className="w-3.5 h-3.5" />
                  {preview.isSubject ? "Use Subject" : "Replace Draft"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
