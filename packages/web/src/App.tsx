// 幕间 · M1 舞台（React + Vite）。界面按 design/prototype 定稿实现，数据来自 /api。
import { getLang, setLang as applyLanguage, type Lang, t as __t } from "./i18n.ts";
import { Suspense, lazy, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { RAIL_WIDTH_DEFAULT, RAIL_WIDTH_MIN, RAIL_WIDTH_STORAGE_KEY, clampRailWidth, parseStoredRailWidth, railWidthMaxFor } from "./rail-width.ts";
import type { ChangeEvent, CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { ApiReactContext, createApiClient, isAbortError, useApi } from "./api.ts";
import { MAX_IMAGE_BYTES, imageDataUrlBytes, safeImageSrc } from "./safe.ts";
import { defaultViewMode, prioritizeDiffRows, relationshipDiffParts, relationshipsForView, resolvePlayerView, visibleDiffRows, visibleFactsForView, visibleOthersForView, visibleThreadsForView } from "./view.ts";
import type { ViewMode } from "./view.ts";
import { ambientLabel, backgroundImageFor, isAmbientPreset } from "./atmosphere.ts";
import { parseCharacterCardFile, cardDataOf } from "./card-files.ts";
import { QUICK_DIRECTIONS, characterColor, normalizeStageText } from "./polish.ts";
import { startAmbient } from "./ambient.ts";
const AddCharacterModal = lazy(() => import("./manage.tsx").then(m => ({ default: m.AddCharacterModal })));
const BranchReplayModal = lazy(() => import("./manage.tsx").then(m => ({ default: m.BranchReplayModal })));
const EndSceneModal = lazy(() => import("./manage.tsx").then(m => ({ default: m.EndSceneModal })));
const EventsPanel = lazy(() => import("./manage.tsx").then(m => ({ default: m.EventsPanel })));
const RegenerateModal = lazy(() => import("./manage.tsx").then(m => ({ default: m.RegenerateModal })));
const ScriptEditorModal = lazy(() => import("./manage.tsx").then(m => ({ default: m.ScriptEditorModal })));
const TurnEditModal = lazy(() => import("./manage.tsx").then(m => ({ default: m.TurnEditModal })));
const Workshop = lazy(() => import("./workshop.tsx").then(m => ({ default: m.Workshop })));
import { SPRITE } from "./sprite.ts";
import { SelectCombo } from "./select-combo.tsx";
import { MODEL_SUGGESTIONS, suggestedModels } from "./models.ts";
import { getCachedPreferences, loadPreferences, updatePreferences } from "./preferences.ts";
import type { AuthorInstallClient, AuthoringInstallStatus, CharacterSnapshot, ConnectionTestResult, ContextBudgetPlan, InnerMonologue, ModelAssignment, ModelAssignments, ModelSettingsPublic, PublicProviderSettings, SceneSnapshot, ScriptListItem, ScriptSnapshot, StateDiff, SuggestionOption, Tier, TurnInputPart, TurnInputPartKind, TurnSnapshot, UiPreferences, UserPersona, WrapHintResult } from "./types.ts";

const TIER_LABEL: Record<Tier, string> = { lead: "主演", recurring: "常驻", arc: "章节", bit: "场次" };
const DEFAULT_CONTEXT_PLAN: ContextBudgetPlan = { rules: 400, scene: 300, states: 720, threads: 200, perCharacter: 120, maxCharacters: 6, recent: 1200, summary: 300, lore: 500, total: 3500 };
const NEXT_TIER: Record<Tier, Tier | null> = { bit: "arc", arc: "recurring", recurring: "lead", lead: null };
const NEXT_TIER_SHORT: Record<Tier, string> = { bit: "提升为章节", arc: "提升为常驻", recurring: "提升为主演", lead: "" };
const ALIVE_LABEL: Record<string, string> = { alive: "正常", injured: "受伤", unconscious: "昏迷", dead: "死亡", missing: "失踪" };
const ALIVE_CLASS: Record<string, string> = { alive: "ok", injured: "warn", unconscious: "warn", dead: "danger", missing: "danger" };
const LIFECYCLE_LABEL: Record<string, string> = { archived: "已归档", active: "未在场", planned: "计划中" };
const KIND_LABEL: Record<string, string> = { setMood: "情绪", move: "位置", setAliveStatus: "状态", learnFact: "得知事实", forgetFact: "遗忘事实", addFact: "新增事实", advanceThread: "线索", addGoal: "新增目标", removeGoal: "移除目标", addCondition: "状况", removeCondition: "移除状况", addItem: "携带", removeItem: "移除物品", setRelationship: "关系", introduceCharacter: "新人物", recallCharacter: "召回入场" };
/** 不可逆操作（server 端 invertOperations 为空）：UI 不允许单条 / 全部撤销，避免必然 400。 */
const IRREVERSIBLE_KINDS = new Set(["introduceCharacter", "recallCharacter", "addLocation"]);
interface DraftInputPart { id: number; kind: TurnInputPartKind; characterId?: string; text: string }
function autoGrowTextarea(el: HTMLTextAreaElement | null): void {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = Math.min(Math.max(el.scrollHeight, 32), 150) + "px";
}
const MODEL_OPTIONS = MODEL_SUGGESTIONS;
type ProviderProtocol = "openai-compatible" | "openai-responses" | "anthropic" | "gemini";
const PROVIDER_PROTOCOLS: ProviderProtocol[] = ["openai-compatible", "openai-responses", "anthropic", "gemini"];
const PROVIDER_PROTOCOL_DEFAULTS: Record<ProviderProtocol, { label: string; baseUrl: string; defaultLabel: string }> = {
  "openai-compatible": { label: "OpenAI 兼容", baseUrl: "http://127.0.0.1:8000/v1", defaultLabel: "自定义网关" },
  "openai-responses": { label: "OpenAI Responses", baseUrl: "https://api.openai.com/v1", defaultLabel: "OpenAI Responses" },
  "anthropic": { label: "Anthropic", baseUrl: "https://api.anthropic.com", defaultLabel: "Anthropic" },
  "gemini": { label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com", defaultLabel: "Google Gemini" },
};
const NEW_PROVIDER_TEST_ID = "__new_provider__";
const SPEAKER_LABEL = (speaker: string, names: Map<string, CharacterSnapshot>, playerId?: string): string => speaker === "director" ? __t("导演指令") : speaker === "narrator" ? __t("旁白") : speaker === playerId ? __t("我 · ") + (names.get(speaker)?.name || speaker) : __t("扮演 ") + (names.get(speaker)?.name || speaker);

function formatValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v.trim() || "—";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.length ? v.map(x => typeof x === "string" ? x : JSON.stringify(x)).join("、") : __t("（无）");
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("stance" in o && "trust" in o) return String(o.stance) + __t(" · 信任 ") + String(o.trust);
    if ("aliveStatus" in o) return __t(ALIVE_LABEL[String(o.aliveStatus)] || String(o.aliveStatus));
    if ("content" in o && "certainty" in o) return String(o.content);
    return JSON.stringify(v);
  }
  return String(v);
}

function Icon({ name, sm, lg, className }: { name: string; sm?: boolean; lg?: boolean; className?: string }) {
  return <svg className={"icon" + (sm ? " sm" : "") + (lg ? " lg" : "") + (className ? " " + className : "")} aria-hidden="true"><use href={"#i-" + name} /></svg>;
}

function Toast({ message }: { message: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!el || typeof el.showPopover !== "function") return;
    try {
      const open = el.matches(":popover-open");
      if (message && !open) el.showPopover();
      else if (!message && open) el.hidePopover?.();
    } catch { /* ignore */ }
  }, [message]);
  return <div ref={ref} className={"toast" + (message ? " show" : "")} role="status" aria-live="polite" popover="manual">{message}</div>;
}

function ModelCombo({ value, options, onChange, ariaLabel, disabled, placeholder }: {
  value: string; options: string[]; onChange: (v: string) => void; ariaLabel: string; disabled?: boolean; placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? options.filter(o => o.toLowerCase().includes(q)) : options;
  }, [filter, options]);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);
  function openMenu() {
    if (disabled) return;
    setFilter("");
    setOpen(true);
    setActive(Math.max(0, options.indexOf(value)));
  }
  function choose(v: string) {
    onChange(v);
    setFilter("");
    setOpen(false);
    inputRef.current?.blur();
  }
  function onKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (disabled) return;
    if (e.key === "ArrowDown") { e.preventDefault(); if (!open) { openMenu(); return; } setActive(i => Math.min(shown.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (!open) { openMenu(); return; } setActive(i => Math.max(0, i - 1)); }
    else if (e.key === "Enter") { if (open && active >= 0 && shown[active]) { e.preventDefault(); choose(shown[active]!); } else if (open) setOpen(false); }
    else if (e.key === "Escape") { if (open) { e.preventDefault(); e.stopPropagation(); setOpen(false); } }
    else if (e.key === "Tab") setOpen(false);
  }
  return (
    <div className="combo" ref={rootRef}>
      <div className="combo-field">
        <input ref={inputRef} className="input combo-input" role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-label={ariaLabel}
          value={value} disabled={disabled} placeholder={placeholder} spellCheck={false} autoComplete="off"
          onChange={(e) => { onChange(e.target.value); setFilter(e.target.value); setOpen(true); setActive(-1); }}
          onClick={() => { if (!open) openMenu(); }}
          onFocus={() => { if (!open) openMenu(); }}
          onKeyDown={onKeyDown} />
        <button className="combo-toggle" type="button" tabIndex={-1} aria-label={__t("展开模型列表")} disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { if (open) setOpen(false); else openMenu(); }}><Icon name="chev" sm /></button>
      </div>
      {open ? (
        <div className="combo-menu" role="listbox" id={listId}>
          {shown.length ? shown.map((m, i) => (
            <button key={m} type="button" role="option" aria-selected={m === value} title={m}
              className={"combo-opt" + (i === active ? " active" : "") + (m === value ? " selected" : "")}
              onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(m)}>
              <span className="combo-opt-name">{m}</span>
              {m === value ? <Icon name="check" sm /> : null}
            </button>
          )) : <div className="combo-empty">{__t("没有匹配的模型；直接输入即可使用自定义模型")}</div>}
        </div>
      ) : null}
    </div>
  );
}

function ProviderModelSelector({ models, selected, onChange, disabled, ariaLabel }: {
  models: string[]; selected: string[]; onChange: (next: string[]) => void; disabled?: boolean; ariaLabel: string;
}) {
  const all = Array.from(new Set([...models, ...selected]));
  return (
    <div className="provider-model-list" role="group" aria-label={ariaLabel}>
      {all.length === 0 ? <div className="help" style={{ margin: 0 }}>{__t("还没有可选模型：可测试连接获取，或手动添加模型名")}</div> : all.map(m => {
        const on = selected.includes(m);
        return (
          <label className={"provider-model-opt" + (on ? " on" : "")} key={m}>
            <input type="checkbox" checked={on} disabled={disabled} aria-label={__t("启用模型 {0}", [m])}
              onChange={(e) => onChange(e.target.checked ? Array.from(new Set([...selected, m])) : selected.filter(x => x !== m))} />
            <span>{m}</span>
          </label>
        );
      })}
    </div>
  );
}

function BrandMark() {
  // 应用图标 D「双幕」：金色幕布 + 四角星 + 脚灯（与 public/favicon.svg 同步）
  return (
    <svg className="brand-svg" viewBox="0 0 128 128" aria-hidden="true">
      <defs>
        <linearGradient id="brandGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f3c964" /><stop offset="1" stopColor="#b9780e" /></linearGradient>
        <clipPath id="brandClip"><rect width="128" height="128" rx="28" /></clipPath>
      </defs>
      <g clipPath="url(#brandClip)">
        <rect width="128" height="128" fill="#131228" />
        <rect x="1.5" y="1.5" width="125" height="125" rx="26.5" fill="none" stroke="#2c2c52" strokeWidth="3" />
        <circle cx="64" cy="46" r="17" fill="#e9b949" opacity=".16" />
        <path d="M64 28 L69.5 40.5 L82 46 L69.5 51.5 L64 64 L58.5 51.5 L46 46 L58.5 40.5 Z" fill="#fff3d0" />
        <path d="M24 24 Q24 14 34 14 H48 Q52 14 52 24 V82 Q46 94 40 84 Q34 94 28 84 Q24 92 24 86 Z" fill="url(#brandGold)" />
        <path d="M35 18 V86 M44 18 V86" stroke="#7a5310" strokeWidth="2" opacity=".38" />
        <g transform="translate(128 0) scale(-1 1)">
          <path d="M24 24 Q24 14 34 14 H48 Q52 14 52 24 V82 Q46 94 40 84 Q34 94 28 84 Q24 92 24 86 Z" fill="url(#brandGold)" />
          <path d="M35 18 V86 M44 18 V86" stroke="#7a5310" strokeWidth="2" opacity=".38" />
        </g>
        <ellipse cx="64" cy="100" rx="26" ry="4" fill="#e9b949" opacity=".25" />
        <circle cx="50" cy="101" r="3" fill="#e9b949" opacity=".85" />
        <circle cx="64" cy="101" r="3" fill="#fff3d0" />
        <circle cx="78" cy="101" r="3" fill="#e9b949" opacity=".85" />
      </g>
    </svg>
  );
}

// 剧本介绍 Markdown 安全渲染：DOMPurify 默认配置之外再收紧——禁止 style 属性与表单/嵌入标签，
// 图片只允许本机 data:image/(png|jpeg|webp|gif) 且 ≤2MB（防止不可信 .lspkg 的 intro 触发外链图片请求或全屏 UI 伪装）。
const MD_SAFE_IMG_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
let mdHookInstalled = false;
function installMarkdownHook(): void {
  if (mdHookInstalled) return; mdHookInstalled = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    try {
      const el = node as Element; const tag = String(el.tagName || "").toUpperCase();
      el.removeAttribute("srcset"); el.removeAttribute("poster"); el.removeAttribute("background");
      if (tag === "IMG") {
        const src = el.getAttribute("src") || "";
        if (!MD_SAFE_IMG_RE.test(src) || imageDataUrlBytes(src) > MAX_IMAGE_BYTES) el.removeAttribute("src");
      } else if (tag === "A") {
        el.removeAttribute("src");
        const href = el.getAttribute("href") || "";
        if (href && !/^(https?:|mailto:|#)/i.test(href)) el.removeAttribute("href");
        el.setAttribute("rel", "noopener noreferrer");
      } else {
        el.removeAttribute("src");
      }
    } catch { /* ignore */ }
  });
}
export function renderMarkdown(md: string): string {
  if (!md || !md.trim()) return "";
  try {
    installMarkdownHook();
    const html = marked.parse(md, { gfm: true, breaks: true, async: false }) as string;
    return DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_ATTR: ["style", "background", "poster", "srcset"], FORBID_TAGS: ["form", "input", "button", "select", "textarea", "iframe", "object", "embed", "link", "meta", "base", "video", "audio", "source", "track"] });
  } catch { return "<p>" + md.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + "</p>"; }
}

function HomeHeader({ crumb, onHome, onSettings }: { crumb: string; onHome: () => void; onSettings: () => void }) {
  return (
    <header className="topbar">
      <button className="brand" type="button" onClick={onHome} aria-label={__t("返回剧本库")} style={{ background: "none", border: 0, padding: 0 }}>
        <span className="brand-mark" aria-hidden="true"><BrandMark /></span>
        <span className="brand-text"><span className="brand-name">{__t("幕间")}</span><span className="brand-sub">Living Stage</span></span>
      </button>
      <nav className="crumb" aria-label={__t("当前位置")}><strong>{crumb}</strong></nav>
      <span className="topbar-spacer"></span>
      <div className="topbar-actions">
<a className="iconbtn" href="https://github.com/xia-sc/living-stage" target="_blank" rel="noopener noreferrer" aria-label={__t("GitHub 仓库")} title={__t("GitHub 仓库")}><Icon name="github" /></a>
        <button className="iconbtn" type="button" aria-label={__t("设置")} title={__t("设置")} onClick={onSettings}><Icon name="sliders" /></button>
      </div>
    </header>
  );
}

function Modal({ wide, title, sub, onClose, footer, children }: { wide?: boolean; title: string; sub: string; onClose: () => void; footer: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (typeof d.showModal === "function" && !d.open) d.showModal();
    return () => { if (d.open) d.close(); };
  }, []);
  return (
    <dialog ref={ref} className={"modal" + (wide ? " wide" : "")} aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="modal-head"><div><h2 className="modal-title" id={titleId}>{title}</h2><p className="modal-sub">{sub}</p></div>
        <button className="iconbtn" type="button" aria-label={__t("关闭")} onClick={onClose}><Icon name="x" /></button></div>
      <div className="modal-body">{children}</div>
      <div className="modal-foot">{footer}</div>
    </dialog>
  );
}

function SettingsModal({ onClose, showToast, postprocessOn, colorsOn, onPostprocessChange, onColorsChange, lang, onLangChange, theme, onThemeChange, suggestionsOn, onSuggestionsChange, onBudgetSaved }: { onClose: () => void; showToast: (m: string) => void; postprocessOn: boolean; colorsOn: boolean; onPostprocessChange: (v: boolean) => void; onColorsChange: (v: boolean) => void; lang: Lang; onLangChange: (l: Lang) => void; theme: "night" | "paper"; onThemeChange: (t: "night" | "paper") => void; suggestionsOn: boolean; onSuggestionsChange: (v: boolean) => void; onBudgetSaved?: (budget: number, plan?: ContextBudgetPlan) => void }) {
  const api = useApi();
  const [tab, setTab] = useState<"model" | "interface" | "persona" | "agent">("model");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [providers, setProviders] = useState<PublicProviderSettings[]>([]);
  const [activeProviderId, setActiveProviderId] = useState("");
  const [assignments, setAssignments] = useState<ModelAssignments>({
    stage: { providerId: "", model: "" }, scribe: { providerId: "", model: "" }, summary: { providerId: "", model: "" }, assist: { providerId: "", model: "" },
  });
  const [providerKeys, setProviderKeys] = useState<Record<string, string>>({});
  const [testResults, setTestResults] = useState<Record<string, ConnectionTestResult>>({});
  const [testingProvider, setTestingProvider] = useState("");
  const [maxTokens, setMaxTokens] = useState(0);
  const [reasoning, setReasoning] = useState("");
  const [contextBudget, setContextBudget] = useState(3500);
  const [budgetPreset, setBudgetPreset] = useState<"3500" | "8000" | "16000" | "32000" | "64000" | "128000" | "custom">("3500");
  const [saving, setSaving] = useState(false);
  const [strict, setStrict] = useState(false);
  const [strictLoaded, setStrictLoaded] = useState(false);
  const [personaLoaded, setPersonaLoaded] = useState(false);
  const [personaSaving, setPersonaSaving] = useState(false);
  const [personaError, setPersonaError] = useState("");
  const [persona, setPersona] = useState<UserPersona>({});
  const [carryPersona, setCarryPersona] = useState(false);
  const [agentTransport, setAgentTransport] = useState<"http" | "stdio">("http");
  const [agentClients, setAgentClients] = useState<Record<AuthorInstallClient, boolean>>({ opencode: true, claude: true, cursor: true, dsh: true, magpie: true });
  const [agentStatus, setAgentStatus] = useState<AuthoringInstallStatus | null>(null);
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentInstalling, setAgentInstalling] = useState(false);
  const [agentError, setAgentError] = useState("");
  const [creatingProvider, setCreatingProvider] = useState(false);
  const [draftProtocol, setDraftProtocol] = useState<ProviderProtocol>("openai-compatible");
  const [draftLabel, setDraftLabel] = useState("");
  const [draftBaseUrl, setDraftBaseUrl] = useState(PROVIDER_PROTOCOL_DEFAULTS["openai-compatible"].baseUrl);
  const [draftKey, setDraftKey] = useState("");
  const [draftAvailableModels, setDraftAvailableModels] = useState<string[]>([]);
  const [draftModels, setDraftModels] = useState<string[]>([]);
  const [draftModelInput, setDraftModelInput] = useState("");
  const [draftTestResult, setDraftTestResult] = useState<ConnectionTestResult | null>(null);
  const [draftTesting, setDraftTesting] = useState(false);
  const [draftError, setDraftError] = useState("");
  const [providerModelInputs, setProviderModelInputs] = useState<Record<string, string>>({});
  useEffect(() => {
    api.getSettings().then((s: ModelSettingsPublic) => {
      const ps: PublicProviderSettings[] = s.providers && s.providers.length
        ? s.providers
        : [{ id: "openai-compatible", label: "OpenAI 兼容", protocol: "openai-compatible", baseUrl: s.baseUrl, hasApiKey: s.hasApiKey, jsonMode: false, reasoningMode: "auto" }];
      const firstId = ps[0]!.id;
      setProviders(ps);
      setActiveProviderId(s.activeProviderId || firstId);
      const loadedAssignments: ModelAssignments = s.assignments ? {
        ...s.assignments,
        assist: s.assignments.assist || { ...s.assignments.summary },
      } : {
        stage: { providerId: firstId, model: s.stageModel }, scribe: { providerId: firstId, model: s.scribeModel },
        summary: { providerId: firstId, model: s.summaryModel }, assist: { providerId: firstId, model: s.summaryModel },
      };
      setAssignments(loadedAssignments);
      setMaxTokens(s.maxTokens ?? 0); setReasoning(s.reasoning ?? "");
      const cb = s.contextBudget ?? 3500;
      setContextBudget(cb);
      setBudgetPreset(cb === 3500 ? "3500" : cb === 8000 ? "8000" : cb === 16000 ? "16000" : cb === 32000 ? "32000" : cb === 64000 ? "64000" : cb === 128000 ? "128000" : "custom");
      setLoaded(true);
    }).catch((e: Error) => setError(__t("读取设置失败：") + e.message));
    api.getStrict().then((r) => { setStrict(!!r.enabled); setStrictLoaded(true); }).catch(() => { setStrictLoaded(false); });
    api.getPersona().then((r) => { setPersona(r || {}); setPersonaLoaded(true); })
      .catch((e: Error) => { setPersonaError(__t("读取用户档案失败：") + e.message); setPersonaLoaded(true); });
    loadPreferences(api).then((prefs) => { setCarryPersona(prefs.packagePersona); }).catch(() => { /* ignore */ });
  }, []);
  useEffect(() => {
    if (tab !== "agent") return;
    let alive = true;
    setAgentLoading(true); setAgentError("");
    api.authoringInstallStatus({ transport: agentTransport }).then((s) => { if (alive) setAgentStatus(s); })
      .catch((e: Error) => { if (alive) setAgentError(__t("读取外部 Agent 配置状态失败：") + e.message); })
      .finally(() => { if (alive) setAgentLoading(false); });
    return () => { alive = false; };
  }, [tab, agentTransport]);
  async function toggleStrict(enabled: boolean) {
    setStrict(enabled); setStrictLoaded(true);
    try { const r = await api.saveStrict(enabled); setStrict(!!r.enabled); showToast(r.enabled ? __t("严格知识模式已开启（按角色分别调用；成本更高）") : __t("严格知识模式已关闭")); }
    catch (e) { setStrict(!enabled); showToast(__t("切换严格知识模式失败：") + (e as Error).message); }
  }
  function updateProvider(id: string, patch: Partial<PublicProviderSettings>) {
    setProviders(prev => prev.map(p => p.id === id ? { ...p, ...patch } : p));
  }
  function openCreateProvider() {
    setDraftProtocol("openai-compatible");
    setDraftLabel("");
    setDraftBaseUrl(PROVIDER_PROTOCOL_DEFAULTS["openai-compatible"].baseUrl);
    setDraftKey("");
    setDraftAvailableModels([]); setDraftModels([]); setDraftModelInput("");
    setDraftTestResult(null); setDraftTesting(false); setDraftError("");
    setCreatingProvider(true);
  }
  function closeCreateProvider() {
    setCreatingProvider(false); setDraftError(""); setDraftTestResult(null); setDraftAvailableModels([]); setDraftModels([]);
  }
  function changeDraftProtocol(next: ProviderProtocol) {
    const prevDefault = PROVIDER_PROTOCOL_DEFAULTS[draftProtocol].baseUrl;
    const nextDefault = PROVIDER_PROTOCOL_DEFAULTS[next].baseUrl;
    setDraftProtocol(next);
    setDraftBaseUrl(prev => (!prev.trim() || prev === prevDefault ? nextDefault : prev));
    setDraftAvailableModels([]); setDraftModels([]); setDraftTestResult(null); setDraftError("");
  }
  function dedupeModels(list: string[]): string[] {
    const out: string[] = [];
    for (const raw of list) { const v = String(raw || "").trim(); if (!v || v.length > 200 || out.includes(v)) continue; out.push(v); if (out.length >= 50) break; }
    return out;
  }
  function addProviderModel(id: string, raw: string): void {
    const models = dedupeModels([...(providers.find(p => p.id === id)?.defaultModels || []), raw]);
    updateProvider(id, { defaultModels: models.length ? models : undefined });
  }
  function setProviderModels(id: string, next: string[]): void {
    const models = dedupeModels(next);
    updateProvider(id, { defaultModels: models.length ? models : undefined });
  }
  async function testDraftProvider() {
    if (draftTesting) return;
    if (!draftBaseUrl.trim()) { setDraftError(__t("网关地址不能为空")); return; }
    setDraftTesting(true); setDraftError("");
    try {
      const apiKey = draftKey.trim();
      const r = await api.testModel({ providerId: NEW_PROVIDER_TEST_ID, protocol: draftProtocol, baseUrl: draftBaseUrl.trim(), ...(apiKey ? { apiKey } : {}) });
      setDraftTestResult(r);
      if (r.ok && r.models.length) {
        const available = r.models.slice(0, 50);
        setDraftAvailableModels(available);
        setDraftModels(prev => prev.length ? prev : available);
      }
    } catch (e) {
      setDraftTestResult({ ok: false, latencyMs: 0, models: [], message: (e as Error).message });
    } finally { setDraftTesting(false); }
  }
  function addDraftModel() {
    const v = draftModelInput.trim();
    if (!v) return;
    setDraftModels(prev => dedupeModels([...prev, v]));
    setDraftModelInput("");
  }
  function createDraftProvider() {
    setDraftError("");
    const baseUrl = draftBaseUrl.trim();
    if (!baseUrl) { setDraftError(__t("网关地址不能为空")); return; }
    try {
      const u = new URL(baseUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("protocol");
    } catch { setDraftError(__t("网关地址需为合法的 http(s) URL")); return; }
    const meta = PROVIDER_PROTOCOL_DEFAULTS[draftProtocol];
    const baseId = draftProtocol === "openai-compatible" ? "custom" : draftProtocol;
    let n = 1; let id = baseId === "custom" ? "custom-" + n : baseId;
    while (providers.some(p => p.id === id)) { n++; id = baseId === "custom" ? "custom-" + n : baseId + "-" + n; }
    const typedLabel = draftLabel.trim();
    const baseLabel = typedLabel || __t(meta.defaultLabel);
    const label = baseId === "custom" && !typedLabel ? baseLabel + " " + n : (n > 1 ? baseLabel + " " + n : baseLabel);
    const models = dedupeModels(draftModels);
    const created: PublicProviderSettings = { id, label, protocol: draftProtocol, baseUrl, hasApiKey: false, jsonMode: false, reasoningMode: "auto", ...(models.length ? { defaultModels: models } : {}) };
    setProviders(prev => [...prev, created]);
    if (draftKey.trim()) setProviderKeys(k => ({ ...k, [id]: draftKey.trim() }));
    setCreatingProvider(false); setDraftError(""); setDraftTestResult(null); setDraftAvailableModels([]); setDraftModels([]); setDraftLabel(""); setDraftKey(""); setDraftModelInput("");
    showToast(__t("已添加供应商：") + label + __t("（保存设置后生效）"));
  }
  const providerInUse = (id: string) => [assignments.stage, assignments.scribe, assignments.summary, assignments.assist, ...(assignments.workshop ? [assignments.workshop] : [])].some(a => a.providerId === id && a.model.trim().length > 0);
  function removeProvider(id: string) {
    if (providers.length <= 1) return;
    if (providerInUse(id)) { showToast(__t("该供应商仍有模型档位在使用，无法删除")); return; }
    const next = providers.filter(p => p.id !== id);
    const fallback = next[0]!.id;
    setProviders(next);
    setAssignments(a => ({
      ...a,
      stage: a.stage.providerId === id ? { ...a.stage, providerId: fallback } : a.stage,
      scribe: a.scribe.providerId === id ? { ...a.scribe, providerId: fallback } : a.scribe,
      summary: a.summary.providerId === id ? { ...a.summary, providerId: fallback } : a.summary,
      assist: a.assist.providerId === id ? { ...a.assist, providerId: fallback } : a.assist,
      ...(a.workshop && a.workshop.providerId === id ? { workshop: { ...a.workshop, providerId: fallback } } : {}),
    }));
    setActiveProviderId(prev => prev === id ? fallback : prev);
    setProviderKeys(k => { const c = { ...k }; delete c[id]; return c; });
    setTestResults(r => { const c = { ...r }; delete c[id]; return c; });
  }
  function setTier(task: "stage" | "scribe" | "summary" | "assist", patch: Partial<ModelAssignment>) {
    setAssignments(prev => ({ ...prev, [task]: { ...prev[task], ...patch } }));
  }
  function chooseBudgetPreset(v: "3500" | "8000" | "16000" | "32000" | "64000" | "128000" | "custom") {
    setBudgetPreset(v);
    if (v !== "custom") setContextBudget(Number(v));
  }
  function setWorkshopProvider(id: string) {
    setAssignments(prev => {
      if (!id) { const next = { ...prev }; delete next.workshop; return next; }
      return { ...prev, workshop: { providerId: id, model: prev.workshop?.model || prev.summary.model } };
    });
  }
  const allModelsFor = (providerId: string, cur: string) => {
    const enabled = providers.find(p => p.id === providerId)?.defaultModels || [];
    if (enabled.length) return suggestedModels([cur, ...enabled]);
    return suggestedModels([
      cur, assignments.stage.model, assignments.scribe.model, assignments.summary.model, assignments.assist.model,
      ...(testResults[providerId]?.models || []).slice(0, 50),
    ]);
  };
  async function save() {
    if (!Number.isFinite(contextBudget) || contextBudget < 1500 || contextBudget > 1000000) {
      setError(__t("上下文预算需在 1500–1000000 之间")); return;
    }
    setSaving(true); setError("");
    try {
      const providerApiKeys: Record<string, string> = {};
      for (const [k, v] of Object.entries(providerKeys)) if (v.trim()) providerApiKeys[k] = v.trim();
      const cleanAssignments: Record<string, ModelAssignment> = {
        stage: { providerId: assignments.stage.providerId, model: assignments.stage.model.trim() },
        scribe: { providerId: assignments.scribe.providerId, model: assignments.scribe.model.trim() },
        summary: { providerId: assignments.summary.providerId, model: assignments.summary.model.trim() },
        assist: { providerId: assignments.assist.providerId, model: assignments.assist.model.trim() },
      };
      if (assignments.workshop) cleanAssignments.workshop = { providerId: assignments.workshop.providerId, model: assignments.workshop.model.trim() };
      const patch: Record<string, unknown> = {
        version: 2, activeProviderId,
        providers: providers.map(p => ({ id: p.id, label: p.label.trim(), protocol: p.protocol, baseUrl: p.baseUrl.trim(), ...(p.defaultModels ? { defaultModels: p.defaultModels } : {}), jsonMode: !!p.jsonMode, reasoningMode: p.reasoningMode === "off" ? "off" : "auto" })),
        assignments: cleanAssignments, maxTokens, reasoning, contextBudget,
        ...(Object.keys(providerApiKeys).length ? { providerApiKeys } : {}),
      };
      const saved = await api.saveSettings(patch);
      onBudgetSaved?.(saved.contextBudget ?? contextBudget, saved.contextBudgetPlan);
      showToast(__t("模型配置已保存到本机"));
    } catch (e) { setError(__t("保存失败：") + (e as Error).message); } finally { setSaving(false); }
  }
  async function test(p: PublicProviderSettings) {
    setTestingProvider(p.id);
    setTestResults(prev => { const c = { ...prev }; delete c[p.id]; return c; });
    try {
      const apiKey = providerKeys[p.id]?.trim();
      const r = await api.testModel({ providerId: p.id, protocol: p.protocol, baseUrl: p.baseUrl.trim(), ...(apiKey ? { apiKey } : {}) });
      setTestResults(prev => ({ ...prev, [p.id]: r }));
      if (r.ok && r.models.length) {
        const discovered = r.models.slice(0, 50);
        setProviders(prev => prev.map(x => x.id === p.id ? { ...x, defaultModels: x.defaultModels && x.defaultModels.length ? x.defaultModels : discovered } : x));
      }
    } catch (e) {
      setTestResults(prev => ({ ...prev, [p.id]: { ok: false, latencyMs: 0, models: [], message: (e as Error).message } }));
    } finally { setTestingProvider(""); }
  }
  const setPersonaField = (k: Exclude<keyof UserPersona, "autoPlayerCharacter">, v: string) => setPersona(prev => ({ ...prev, [k]: v }));
  const agentClientList: AuthorInstallClient[] = ["opencode", "claude", "cursor", "dsh", "magpie"];
  const agentClientLabels: Record<AuthorInstallClient, string> = { opencode: "OpenCode", claude: "Claude Code", cursor: "Cursor", dsh: "DeepSeek Harness (dsh)", magpie: "Magpie" };
  const skillStatusLabel = (s: string) => s === "installed" ? __t("已安装") : s === "outdated" ? __t("需更新") : s === "missing" ? __t("未安装") : __t("不适用");
  const skillVersionSuffix = (sk: { status: string; version?: string | null; latestVersion?: string }) => {
    if (sk.status === "not-supported") return "";
    if (sk.status === "outdated" && sk.version && sk.latestVersion && sk.version !== sk.latestVersion) return " · v" + sk.version + " → v" + sk.latestVersion;
    if (sk.status === "installed") return sk.version ? " · v" + sk.version : "";
    return sk.latestVersion ? " · " + __t("最新 v{0}", [sk.latestVersion]) : "";
  };
  const outdatedSkillClients = agentStatus ? agentClientList.filter(c => agentStatus.clients[c].skill.status === "outdated") : [];
  const mcpStatusLabel = (s: string) => s === "configured" ? __t("已配置") : s === "outdated" ? __t("需更新") : s === "missing" ? __t("未配置") : __t("配置错误");
  async function installAgentConfig() {
    const clients = agentClientList.filter(c => agentClients[c]);
    if (!clients.length) { showToast(__t("请至少选择一个客户端")); return; }
    setAgentInstalling(true); setAgentError("");
    try {
      const r = await api.installAuthoring({ clients, transport: agentTransport });
      setAgentStatus(r.status);
      const changed = r.install.actions.filter(a => a.action === "created" || a.action === "updated").length;
      showToast(changed ? __t("Skill 与 MCP 配置已写入（{0} 项更新）", [String(changed)]) : __t("Skill 与 MCP 配置已是最新"));
    } catch (e) { setAgentError(__t("保存失败：") + (e as Error).message); }
    finally { setAgentInstalling(false); }
  }
  async function savePersona() {
    setPersonaSaving(true); setPersonaError("");
    try {
      await api.savePersona(persona);
      await updatePreferences(api, { packagePersona: carryPersona });
      showToast(carryPersona ? __t("用户档案已保存（跨剧本共用；导出剧本包会携带）") : __t("用户档案已保存（跨剧本共用；导出剧本包默认不携带）"));
    } catch (e) { setPersonaError(__t("保存失败：") + (e as Error).message); } finally { setPersonaSaving(false); }
  }
  const tabBtn = (id: typeof tab, label: string) => (
    <button key={id} id={"settings-tab-" + id} className="rail-tab" type="button" role="tab" aria-selected={tab === id}
      aria-controls={"settings-panel-" + id} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
        e.preventDefault();
        const order: typeof tab[] = ["model", "interface", "persona", "agent"];
        const idx = order.indexOf(tab);
        const next = e.key === "Home" ? order[0]! : e.key === "End" ? order[order.length - 1]! : order[(idx + (e.key === "ArrowRight" ? 1 : -1) + order.length) % order.length]!;
        setTab(next);
      }}>{label}</button>
  );
  const footer = tab === "model"
    ? <><button className="btn ghost" type="button" onClick={onClose}>{__t("取消")}</button><button className="btn primary" type="button" disabled={!loaded || saving} onClick={() => void save()}>{saving ? __t("保存中…") : __t("保存")}</button></>
    : tab === "persona"
      ? <><button className="btn ghost" type="button" onClick={onClose}>{__t("取消")}</button><button className="btn primary" type="button" disabled={personaSaving || !personaLoaded} onClick={() => void savePersona()}>{__t("保存用户档案")}</button></>
      : <button className="btn primary" type="button" onClick={onClose}>{__t("关闭")}</button>;
  return (
    <Modal wide title={__t("设置")} sub={__t("界面、舞台显示、行动建议、模型与网关与用户档案集中在这里；密钥只存本机，不写日志、不回显")} onClose={onClose} footer={footer}>
      <div className="manage-tabs" role="tablist" aria-label={__t("设置分区")}>
        {tabBtn("model", __t("模型与网关"))}
        {tabBtn("interface", __t("界面与舞台"))}
        {tabBtn("persona", __t("用户档案（persona）"))}
        {tabBtn("agent", __t("外部 Agent"))}
      </div>
      {tab === "model" ? (
        <>
          {!loaded && !error ? <div className="boot"><span className="spinner" aria-hidden="true"></span>{__t("读取模型设置…")}</div> : null}
          {error ? <div className="error-banner" role="alert">{error}</div> : null}
          <div className="field"><span className="flabel">{__t("供应商")}</span>
            <div className="help">{__t("可配置多个供应商（OpenAI 兼容 / OpenAI Responses / Anthropic / Gemini）；新增供应商时选择协议并勾选启用的模型；主演出 / 场记 / 剧情摘要 / 建议与评审 / 工坊任务可分别选择供应商与模型。密钥只保存在本机环境变量或本次会话内存，不写入数据库。")}</div>
            {providers.map(p => (
              <div className="provider-card" key={p.id}>
                <div className="provider-head">
                  <strong>{p.label || p.id}</strong><code>{p.id}</code>{p.protocol !== p.id ? <code>{p.protocol}</code> : null}
                  {p.id !== "openai-compatible" ? (
                    <button className="btn sm ghost" type="button" disabled={providerInUse(p.id)} title={providerInUse(p.id) ? __t("仍有模型档位在使用该供应商，请先切换为其他供应商后再删除") : undefined} aria-label={providerInUse(p.id) ? __t("仍有模型档位在使用该供应商，请先切换为其他供应商后再删除") : __t("删除")} onClick={() => removeProvider(p.id)}>{providerInUse(p.id) ? __t("使用中") : __t("删除")}</button>
                  ) : null}
                </div>
                <div className="tier-row"><span className="tier-name">{__t("名称")}</span><input className="input" aria-label={__t("供应商名称")} value={p.label} onChange={e => updateProvider(p.id, { label: e.target.value })} /></div>
                <div className="tier-row"><span className="tier-name">{__t("网关地址")}</span><input className="input" type="url" aria-label={__t("供应商网关地址")} value={p.baseUrl} spellCheck={false} autoComplete="off" onChange={e => updateProvider(p.id, { baseUrl: e.target.value })} /></div>
                <div className="tier-row"><span className="tier-name">{__t("API 密钥")}</span><input className="input" type="password" aria-label={__t("供应商 API 密钥")} value={providerKeys[p.id] || ""} autoComplete="off" placeholder={p.hasApiKey ? __t("已保存（留空则保持不变；不回显）") : __t("未设置（来自 .env.local 或在此输入）")} onChange={e => setProviderKeys(k => ({ ...k, [p.id]: e.target.value }))} /></div>
                <label className="check-row"><input type="checkbox" checked={!!p.jsonMode} onChange={e => updateProvider(p.id, { jsonMode: e.target.checked })} aria-label={__t("JSON 模式")} /><span>{__t("JSON 模式（实验性）：对需要 JSON 的调用附加 response_format / text.format / responseMimeType；Anthropic 忽略；不替代校验，部分网关可能不支持")}</span></label>
                <label className="check-row"><input type="checkbox" checked={p.reasoningMode !== "off"} onChange={e => updateProvider(p.id, { reasoningMode: e.target.checked ? "auto" : "off" })} aria-label={__t("发送推理参数")} /><span>{__t("发送推理参数（关闭 = 不发送 reasoning_effort / thinking 字段；网关不支持时可关）")}</span></label>
                <div className="provider-actions">
                  <button className="btn sm" type="button" disabled={testingProvider === p.id} onClick={() => void test(p)}>{testingProvider === p.id ? __t("测试中…") : __t("测试连接")}</button>
                  {testResults[p.id] ? <span className={"test-inline" + (testResults[p.id]!.ok ? " ok" : " fail")}>{testResults[p.id]!.ok ? __t("已连接 · ") + testResults[p.id]!.models.length + __t(" 个模型 · ") + testResults[p.id]!.latencyMs + " ms" : __t("连接失败：") + testResults[p.id]!.message}</span> : null}
                </div>
                <div className="provider-models">
                  <div className="provider-models-head">
                    <span className="tier-name">{__t("启用模型")}</span>
                    <span className="help" style={{ margin: 0 }}>{__t("已选 {0} 个", [(p.defaultModels || []).length])}</span>
                  </div>
                  <ProviderModelSelector models={[...(testResults[p.id]?.models || []).slice(0, 50)]} selected={p.defaultModels || []} onChange={(next) => setProviderModels(p.id, next)} ariaLabel={__t("选择启用的模型")} />
                  <div className="provider-model-add">
                    <input className="input" aria-label={__t("手动添加模型名")} placeholder={__t("手动添加模型名")} value={providerModelInputs[p.id] || ""} onChange={e => setProviderModelInputs(prev => ({ ...prev, [p.id]: e.target.value }))}
                      onKeyDown={e => {
                        if (e.key === "Enter") { e.preventDefault(); const v = (providerModelInputs[p.id] || "").trim(); if (v) { addProviderModel(p.id, v); setProviderModelInputs(prev => ({ ...prev, [p.id]: "" })); } }
                      }} />
                    <button className="btn sm" type="button" onClick={() => { const v = (providerModelInputs[p.id] || "").trim(); if (!v) return; addProviderModel(p.id, v); setProviderModelInputs(prev => ({ ...prev, [p.id]: "" })); }}>{__t("添加")}</button>
                  </div>
                </div>
              </div>
            ))}
            {creatingProvider ? (
              <div className="provider-card provider-create">
                <div className="provider-head"><strong>{__t("新增供应商")}</strong></div>
                <div className="tier-row"><span className="tier-name">{__t("名称")}</span><input className="input" aria-label={__t("供应商名称")} placeholder={__t("留空使用默认名称")} value={draftLabel} onChange={e => setDraftLabel(e.target.value)} /></div>
                <div className="tier-row"><span className="tier-name">{__t("协议")}</span><SelectCombo ariaLabel={__t("供应商协议")} value={draftProtocol} options={PROVIDER_PROTOCOLS.map(pr => ({ value: pr, label: __t(PROVIDER_PROTOCOL_DEFAULTS[pr].label) }))} onChange={(v) => changeDraftProtocol(v as ProviderProtocol)} /></div>
                <div className="tier-row"><span className="tier-name">{__t("网关地址")}</span><input className="input" type="url" aria-label={__t("供应商网关地址")} value={draftBaseUrl} spellCheck={false} autoComplete="off" onChange={e => setDraftBaseUrl(e.target.value)} /></div>
                <div className="tier-row"><span className="tier-name">{__t("API 密钥")}</span><input className="input" type="password" aria-label={__t("供应商 API 密钥")} value={draftKey} autoComplete="off" placeholder={__t("未设置（来自 .env.local 或在此输入）")} onChange={e => setDraftKey(e.target.value)} /></div>
                <div className="provider-models">
                  <div className="provider-models-head">
                    <span className="tier-name">{__t("启用模型")}</span>
                    <button className="btn sm" type="button" disabled={draftTesting || !draftBaseUrl.trim()} onClick={() => void testDraftProvider()}>{draftTesting ? __t("正在获取模型…") : __t("测试连接并获取模型")}</button>
                    {draftTestResult ? <span className={"test-inline" + (draftTestResult.ok ? " ok" : " fail")}>{draftTestResult.ok ? __t("已连接 · ") + draftTestResult.models.length + __t(" 个模型 · ") + draftTestResult.latencyMs + " ms" : __t("连接失败：") + draftTestResult.message}</span> : null}
                  </div>
                  <ProviderModelSelector models={draftAvailableModels} selected={draftModels} onChange={setDraftModels} disabled={draftTesting} ariaLabel={__t("选择启用的模型")} />
                  <div className="provider-model-add">
                    <input className="input" aria-label={__t("手动添加模型名")} placeholder={__t("手动添加模型名")} value={draftModelInput} onChange={e => setDraftModelInput(e.target.value)}
                      onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addDraftModel(); } }} />
                    <button className="btn sm" type="button" onClick={addDraftModel}>{__t("添加")}</button>
                  </div>
                  <div className="help">{__t("可选择启用的模型；启用模型会出现在模型档位的下拉建议中；留空则模型档位沿用测试连接结果或手动输入。")}</div>
                </div>
                {draftError ? <div className="ws-alert error" role="alert">{draftError}</div> : null}
                <div className="provider-actions">
                  <button className="btn sm ghost" type="button" onClick={closeCreateProvider}>{__t("取消")}</button>
                  <button className="btn sm primary" type="button" onClick={createDraftProvider}>{__t("创建供应商")}</button>
                </div>
              </div>
            ) : (
              <div style={{ marginTop: "8px", display: "flex", gap: "6px", flexWrap: "wrap" }}>
                <button className="btn sm" type="button" onClick={openCreateProvider}>{__t("新增供应商")}</button>
              </div>
            )}
            <div className="help">{__t("密钥只写本次会话内存；持久配置请写入 .env.local 或环境变量（自定义供应商使用 LIVING_STAGE_PROVIDER_<ID>_API_KEY；OpenAI Responses 可用 OPENAI_RESPONSES_API_KEY）。")}</div>
            <div className="help">{__t("Anthropic / Gemini 供应商可使用 ANTHROPIC_API_KEY / GEMINI_API_KEY；协议在创建供应商时选择，创建后按所选协议调用。")}</div>
          </div>
          <div className="field"><span className="flabel">{__t("模型档位")}</span>
            {([
              ["stage", __t("主演出"), __t("质量优先")],
              ["scribe", __t("场记"), __t("便宜 / 快")],
              ["summary", __t("剧情摘要"), __t("场末 / 章末 / 前情压缩")],
              ["assist", __t("建议与评审"), __t("行动建议 / 收尾 / 评审 / 草案")],
            ] as const).map(([task, label, sub]) => (
              <div className="tier-row model-assign" key={task}>
                <span className="tier-name">{label}<small>{sub}</small></span>
                <SelectCombo ariaLabel={__t("任务供应商")} value={assignments[task].providerId} options={providers.map(p => ({ value: p.id, label: p.label || p.id }))} onChange={(v) => setTier(task, { providerId: v })} />
                <ModelCombo value={assignments[task].model} options={allModelsFor(assignments[task].providerId, assignments[task].model)} ariaLabel={__t("任务模型")} onChange={(v) => setTier(task, { model: v })} />
              </div>
            ))}
            <div className="tier-row model-assign">
              <span className="tier-name">{__t("工坊（可选）")}<small>{__t("AI 工坊")}</small></span>
              <SelectCombo ariaLabel={__t("工坊供应商")} value={assignments.workshop?.providerId || ""} options={[{ value: "", label: __t("跟随摘要") }, ...providers.map(p => ({ value: p.id, label: p.label || p.id }))]} onChange={(v) => setWorkshopProvider(v)} />
              <ModelCombo value={assignments.workshop?.model || ""} options={assignments.workshop ? allModelsFor(assignments.workshop.providerId, assignments.workshop.model) : []} ariaLabel={__t("工坊模型")} disabled={!assignments.workshop} placeholder={assignments.workshop ? undefined : __t("跟随摘要")} onChange={(v) => setAssignments(prev => prev.workshop ? { ...prev, workshop: { ...prev.workshop, model: v } } : prev)} />
            </div>
            <div className="help">{__t("AI 剧本工坊 Step 1 的「生成模型（可选）」是本次调用的模型覆盖；留空时使用这里的工坊档位（未指定则跟随摘要）。")}</div>
            <div className="help">{__t("剧情摘要档位用于场末 / 章末摘要与前情压缩；建议与评审档位用于行动建议、收尾建议、导演草案与评审；工坊未单独指定时跟随剧情摘要。")}</div>
          </div>
          <div className="field"><span className="flabel">{__t("成本与输出限制")}</span>
            <div className="tier-row"><span className="tier-name">max_tokens<small>{__t("0 = 不传（由模型决定）")}</small></span><input className="input" type="number" min={0} step={64} aria-label={__t("输出 token 上限")} value={maxTokens} onChange={(e) => setMaxTokens(Math.max(0, Number(e.target.value) || 0))} /></div>
            <div className="tier-row"><span className="tier-name">reasoning<small>{__t("推理强度（按协议映射）")}</small></span><SelectCombo ariaLabel={__t("推理强度")} value={reasoning} options={[{ value: "", label: __t("默认（不传）") }, { value: "low", label: "low" }, { value: "medium", label: "medium" }, { value: "high", label: "high" }]} onChange={(v) => setReasoning(v)} /></div>
            <div className="help">{__t("主演出 / 场记 / 摘要共用限制；max_tokens ≤ 0 或 reasoning 留空时不发送对应字段。按供应商协议映射：OpenAI 兼容 reasoning_effort、Anthropic extended thinking、Gemini thinkingConfig；会提高延迟与费用，推理 token 占用输出预算；不支持时留默认或关闭该供应商的「发送推理参数」。")}</div></div>
          <div className="field"><span className="flabel">{__t("上下文预算")}</span>
            <div className="tier-row model-assign">
              <span className="tier-name">{__t("档位")}</span>
              <SelectCombo ariaLabel={__t("上下文预算档位")} value={budgetPreset} options={[
                { value: "3500", label: __t("精简（3500 token）") },
                { value: "8000", label: __t("标准（8000 token）") },
                { value: "16000", label: __t("长上下文（16000 token）") },
                { value: "32000", label: __t("加长上下文（32000 token）") },
                { value: "64000", label: __t("超长上下文（64000 token）") },
                { value: "128000", label: __t("128k 上下文（128000 token）") },
                { value: "custom", label: __t("自定义") },
              ]} onChange={(v) => chooseBudgetPreset(v as "3500" | "8000" | "16000" | "32000" | "64000" | "128000" | "custom")} />
            </div>
            {budgetPreset === "custom" ? (
              <div className="tier-row"><span className="tier-name">{__t("自定义上限")}<small>1500–1000000</small></span><input className="input" type="number" min={1500} max={1000000} step={500} aria-label={__t("自定义上下文 token 上限")} value={contextBudget} onChange={(e) => setContextBudget(e.target.value === "" ? 0 : Math.floor(Number(e.target.value) || 0))} /></div>
            ) : null}
            <div className="help">{__t("每轮注入的动态故事上下文上限（规则、场次卡、在场状态卡、未结线索、最近原文、摘要、设定检索）；各分项按比例缩放，切换后从下一回合生效。预算越大越连贯，但输入费用与延迟也越高；超长场次仍会自动压缩前情摘要。")}</div>
            {contextBudget > 64000 ? <div className="help" style={{ color: "var(--warn)" }}>{__t("超过 64,000 token 会显著增加费用、首字延迟，并可能超出当前模型上下文窗口；请确认所选模型支持后再使用。")}</div> : null}
          </div>
          <div className="field"><span className="flabel">{__t("严格知识模式（实验性）")}</span>
            <label className="check-row"><input type="checkbox" checked={strict} disabled={!strictLoaded} onChange={(e) => void toggleStrict(e.target.checked)} aria-label={__t("严格知识模式")} /><span>{__t("按角色分别调用主演出：只给每个角色注入 ta 自己 knows 的事实、自身状态、公开场景与最近正文；其他角色档案 / 未知事实 / 线索备注 / 设定库 / 摘要不进入该角色调用（成本更高）")}</span></label>
            <div className="help">{__t("开启后主演出只写旁白与动作，各在场 NPC 的对白由各自的独立调用生成（约 1 次旁白 + 每角色 1 次 + 场记 1 次）；全局开关，存在本机 settings（不随剧本包导出）；关闭即回到原单次主演出。")}</div></div>
        </>
      ) : null}
      {tab === "interface" ? (
        <>
          <div className="field"><span className="flabel">{__t("界面语言")}</span>
            <SelectCombo ariaLabel={__t("界面语言")} value={lang} options={[{ value: "zh", label: "中文" }, { value: "en", label: "English" }]} onChange={(v) => onLangChange(v === "en" ? "en" : "zh")} />
            <div className="help">{__t("切换界面语言只影响界面标签与提示；剧本内容、AI 输出与后端错误消息保持原文。设置保存在本机浏览器。")}</div>
          </div>
          <div className="field"><span className="flabel">{__t("主题")}</span>
            <div className="seg-row" role="group" aria-label={__t("主题")}>
              <button className="btn sm" type="button" aria-pressed={theme === "night"} onClick={() => onThemeChange("night")}>{__t("夜幕")}</button>
              <button className="btn sm" type="button" aria-pressed={theme === "paper"} onClick={() => onThemeChange("paper")}>{__t("纸页")}</button>
            </div>
            <div className="help">{__t("保留夜幕 / 纸页双主题；默认夜幕，选择保存在本机浏览器。")}</div>
          </div>
          <div className="field"><span className="flabel">{__t("舞台显示（立即生效）")}</span>
            <label className="check-row"><input type="checkbox" checked={postprocessOn} onChange={(e) => onPostprocessChange(e.target.checked)} aria-label={__t("输出后处理")} /><span>{__t("输出后处理：清洗 AI 输出的角色名前缀、外层引号、Markdown 标记与多余空白（仅展示层，不改原文 / 存档）")}</span></label>
            <label className="check-row"><input type="checkbox" checked={colorsOn} onChange={(e) => onColorsChange(e.target.checked)} aria-label={__t("按角色着色")} /><span>{__t("按角色着色：对白按角色使用不同颜色（名字 / 左边框 / 头像描边）；关闭则沿用主题金色")}</span></label>
            <div className="help">{__t("两项仅影响舞台显示，保存在本机浏览器；原文与事件流保持原样，可随时关闭对照。")}</div></div>
          <div className="field"><span className="flabel">{__t("行动建议")}</span>
            <label className="check-row"><input type="checkbox" checked={suggestionsOn} onChange={(e) => onSuggestionsChange(e.target.checked)} aria-label={__t("行动建议")} /><span>{__t("行动建议：每轮结束后给出 2–3 个带代价的可选行动；生成失败不影响正回合，关闭后不再请求 / 显示。")}</span></label>
            <div className="help">{__t("仅在设置了「我的角色」且本场未结束时生效；全局开关保存在本机浏览器；也可在「编辑剧本资料 → 剧本信息」为单个剧本关闭行动建议。")}</div></div>
        </>
      ) : null}
      {tab === "persona" ? (
        <>
          {personaError ? <div className="error-banner" role="alert">{personaError}</div> : null}
          {!personaLoaded ? <div className="rail-empty"><span className="spinner" aria-hidden="true"></span> {__t("读取用户档案…")}</div> : (
            <div className="manage-fields">
              <label>{__t("称呼（NPC 怎么称呼你）")}<input value={persona.address || ""} onChange={e => setPersonaField("address", e.target.value)} placeholder={__t("如：阿岚 / 小岚")} aria-label={__t("称呼")} /></label>
              <label>{__t("名字")}<input value={persona.name || ""} maxLength={20} onChange={e => setPersonaField("name", e.target.value)} placeholder={__t("你的名字（可选，最多 20 字符）")} aria-label={__t("名字")} /></label>
              <label>{__t("代词")}<input value={persona.pronouns || ""} onChange={e => setPersonaField("pronouns", e.target.value)} placeholder={__t("如：他 / 她 / ta")} aria-label={__t("代词")} /></label>
              <label>{__t("口头禅 / 说话习惯")}<input value={persona.catchphrase || ""} onChange={e => setPersonaField("catchphrase", e.target.value)} placeholder={__t("可选")} aria-label={__t("口头禅")} /></label>
              <label className="mf-full">{__t("性格（{{USER}} / 我的角色参考）")}<textarea value={persona.personality || ""} onChange={e => setPersonaField("personality", e.target.value)} placeholder={__t("可选")} aria-label={__t("性格")} /></label>
              <label className="mf-full">{__t("背景（{{USER}} / 我的角色参考）")}<textarea value={persona.background || ""} onChange={e => setPersonaField("background", e.target.value)} placeholder={__t("可选")} aria-label={__t("背景")} /></label>
              <label className="mf-full">{__t("雷点（请避免的称呼 / 桥段 / 内容）")}<textarea value={persona.petPeeves || ""} onChange={e => setPersonaField("petPeeves", e.target.value)} placeholder={__t("可选")} aria-label={__t("雷点")} /></label>
              <label className="mf-full">{__t("扮演偏好（希望的氛围 / 互动方式）")}<textarea value={persona.playPreferences || ""} onChange={e => setPersonaField("playPreferences", e.target.value)} placeholder={__t("可选")} aria-label={__t("扮演偏好")} /></label>
              <div className="mf-full check-row">
                <input type="checkbox" aria-label={__t("出现 {{USER}} 时默认设为我的角色")} checked={persona.autoPlayerCharacter === true} onChange={e => setPersona(prev => ({ ...prev, autoPlayerCharacter: e.target.checked }))} /><span>{__t("导入的剧本里出现 {{USER}} 人物时，默认把 ta 设为「我的角色」（默认关；仍可在剧本里随时切换）")}</span></div>
              <div className="mf-full check-row">
                <input type="checkbox" aria-label={__t("导出剧本包时携带用户档案")} checked={carryPersona} onChange={e => setCarryPersona(e.target.checked)} /><span>{__t("导出剧本包时携带用户档案（默认不携带；导入带档案的包会写入本机用户档案）")}</span></div>
              <div className="mf-full" style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: 1.6 }}>{__t("用户档案只存本机、跨剧本共用；以【用户档案】在规则预算内注入上下文（不设置时不注入）。导出剧本包默认不携带；勾选后包内会包含 persona.json。导入 / 写入含 {{USER}} 的剧本或剧本包时会用这里的名字替换（最多 20 字符）。")}</div>
            </div>
          )}
        </>
      ) : null}
      {tab === "agent" ? (
        <>
          <p className="help" style={{ marginTop: 0 }}>{__t("将 Authoring Draft、Skill 与 MCP / CLI 配置集中在这里，让外部 Agent 能为幕间写剧本并导入。")}</p>
          {agentError ? <div className="error-banner" role="alert">{agentError}</div> : null}
          <div className="field"><span className="flabel">{__t("连接方式")}</span>
            <div className="seg-row" role="group" aria-label={__t("连接方式")}>
              <button className="btn sm" type="button" aria-pressed={agentTransport === "http"} onClick={() => setAgentTransport("http")}>{__t("HTTP（内嵌 /mcp 端点，推荐）")}</button>
              <button className="btn sm" type="button" aria-pressed={agentTransport === "stdio"} onClick={() => setAgentTransport("stdio")}>{__t("stdio（本地子进程）")}</button>
            </div>
            <div className="help">{__t("HTTP 直接连接幕间服务器 /mcp（免去额外进程）；stdio 由客户端启动 node 子进程。")}</div>
          </div>
          <div className="field"><span className="flabel">{__t("写入的客户端")}</span>
            <div className="agent-clients">
              {agentClientList.map(c => (
                <label key={c} className="check-row"><input type="checkbox" checked={agentClients[c]} onChange={(e) => setAgentClients(prev => ({ ...prev, [c]: e.target.checked }))} /><span>{agentClientLabels[c]}</span></label>
              ))}
            </div>
            <div style={{ marginTop: "8px" }}><button className="btn primary" type="button" disabled={agentInstalling} onClick={() => void installAgentConfig()}>{agentInstalling ? __t("写入中…") : __t("安装 / 更新 Skill 与 MCP 配置")}</button></div>
            <div className="help">{__t("会把 skills/living-stage-author 复制到对应客户端的 skills 目录，并合并写入其 MCP 配置（保留其他设置与服务）。dsh 写入 ~/.dsh/profiles/*/cordis.patch.yml；magpie 通过本机 magpie CLI 写入 Library 与同步。")}</div>
            {agentStatus?.skillVersion ? <div className="help">{__t("当前 Skill 版本：v{0}；更新后请重启 Agent 会话；旧草案无需迁移。", [agentStatus.skillVersion])}</div> : null}</div>
          <div className="field"><span className="flabel">{__t("安装状态")}</span>
            {outdatedSkillClients.length ? (
              <div className="agent-upgrade" role="status">
                <strong>{__t("检测到旧版 Skill（{0} 个客户端）", [String(outdatedSkillClients.length)])}</strong>
                <span>{__t("最新版本 v{0}。请点上方「安装 / 更新 Skill 与 MCP 配置」，或在幕间仓库运行 npm run author:install -- --skills-only，然后重启 Agent 会话。旧草案无需迁移；新版新增可选开场 opening 字段，详见 skills/living-stage-author/CHANGELOG.md。", [agentStatus?.skillVersion || ""])}</span>
              </div>
            ) : null}
            {agentLoading && !agentStatus ? <div className="rail-empty"><span className="spinner" aria-hidden="true"></span> {__t("读取安装状态…")}</div> : null}
            {agentStatus ? (
              <div className="agent-status">
                {agentClientList.map(c => {
                  const st = agentStatus.clients[c];
                  return (
                    <div className="agent-client" key={c}>
                      <div className="agent-client-head"><strong>{agentClientLabels[c]}</strong><span>{__t("Skill：{0}", [skillStatusLabel(st.skill.status) + skillVersionSuffix(st.skill)])}</span><span>{__t("MCP：{0}", [mcpStatusLabel(st.mcp.status)])}</span></div>
                      {st.skill.path ? <div className="agent-path">{st.skill.path}</div> : null}
                      <div className="agent-path">{st.mcp.path}{st.mcp.error ? " — " + st.mcp.error : ""}</div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
          <div className="field"><span className="flabel">{__t("MCP 端点 / CLI")}</span>
            <div className="agent-path">{__t("MCP 端点：")}{(agentStatus && agentStatus.transport === "http" ? agentStatus.mcpUrl : ((agentStatus?.baseUrl || (typeof window !== "undefined" ? window.location.origin : "")) + "/mcp"))}</div>
            <div className="agent-path">{__t("stdio 命令：")}{"node " + (agentStatus?.serverPath || "packages/mcp/src/server.ts")}</div>
            <pre className="agent-code">{`node scripts/living-stage-author.mts validate <draft.json>\nnode scripts/living-stage-author.mts preview <draft.json>\nnode scripts/living-stage-author.mts import <draft.json>\nnode scripts/living-stage-author.mts update <scriptId> <draft.json> --confirm\nnode scripts/living-stage-author.mts delete <scriptId> --confirm\nnode scripts/living-stage-author.mts guide`}</pre>
            <div className="help">{__t("Authoring Draft 字段与说明见 docs/AUTHORING.md 与 skills/living-stage-author/；外部 Agent 按契约生成 JSON 后用 MCP 工具或 CLI 校验并导入。")}</div>
          </div>
        </>
      ) : null}
    </Modal>
  );
}

function ImportModal({ scriptId, sceneId, onClose, onImported, showToast }: { scriptId: string; sceneId: string; onClose: () => void; onImported: () => Promise<void> | void; showToast: (m: string) => void }) {
  const api = useApi();
  const [mode, setMode] = useState<"ccv3" | "worldbook">("ccv3");
  const [card, setCard] = useState<unknown | null>(null);
  const [bookData, setBookData] = useState<unknown | null>(null);
  const [preview, setPreview] = useState<{ name: string; description: string; loreCount: number; format?: string; icon?: string; note?: string } | null>(null);
  const [bookPreview, setBookPreview] = useState<{ count: number } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState("");
  function switchMode(m: "ccv3" | "worldbook") { setMode(m); setCard(null); setBookData(null); setPreview(null); setBookPreview(null); setError(""); setFileName(""); }
  function parseFile(text: string) {
    try {
      const obj = JSON.parse(text) as unknown;
      if (mode === "ccv3") {
        const root = obj as Record<string, any>; const data = (root && typeof root.data === "object" ? root.data : root) as Record<string, any>;
        const name = String(data.name || "").trim(); if (!name) throw new Error(__t("缺少 name 字段（不是 CCv3 角色卡？）"));
        const entries = data.character_book && Array.isArray(data.character_book.entries) ? data.character_book.entries : [];
        setCard(obj); setBookData(null); setBookPreview(null);
        setPreview({ name, description: String(data.description || "").slice(0, 90), loreCount: entries.filter((x: any) => x && x.enabled !== false && x.content).length, format: __t("JSON（CCv3）") }); setError("");
      } else {
        const root = obj as Record<string, any>;
        const src = root && typeof root.data === "object" ? root.data as Record<string, any> : root;
        const entriesField = src && src.entries !== undefined ? src.entries : src;
        const arr: any[] = Array.isArray(entriesField) ? entriesField : (entriesField && typeof entriesField === "object" ? Object.values(entriesField) : []);
        const count = arr.filter((x: any) => x && typeof x === "object" && x.enabled !== false && String(x.content || "").trim()).length;
        if (!arr.length) throw new Error(__t("未找到 entries（不是世界书 JSON？）"));
        setBookData(obj); setCard(null); setPreview(null); setBookPreview({ count }); setError("");
      }
    } catch (err) { setCard(null); setBookData(null); setPreview(null); setBookPreview(null); setError(__t("解析失败：") + (err as Error).message); }
  }
  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files && e.target.files[0]; if (!f) return; setFileName(f.name);
    if (f.size > 32 * 1024 * 1024) { setCard(null); setBookData(null); setPreview(null); setBookPreview(null); setError(__t("文件过大（上限 32MB）")); return; }
    if (mode === "worldbook" || /\.json$/i.test(f.name)) { parseFile(await f.text()); return; }
    try {
      const parsed = parseCharacterCardFile(new Uint8Array(await f.arrayBuffer()), f.name);
      const data = cardDataOf(parsed.card);
      const book = data.character_book && typeof data.character_book === "object" ? data.character_book as Record<string, unknown> : null;
      const entries = book && Array.isArray(book.entries) ? book.entries as unknown[] : [];
      setCard(parsed.card); setBookData(null); setBookPreview(null);
      setPreview({ name: String(data.name || ""), description: String(data.description || "").slice(0, 90), loreCount: entries.filter((x: any) => x && x.enabled !== false && x.content).length, format: parsed.format === "png" ? __t("PNG（ccv3）") : __t("CHARX（CCv3）"), icon: parsed.icon, note: parsed.warnings && parsed.warnings.length ? __t("提示：") + parsed.warnings.join("；") : undefined });
      setError("");
    } catch (err) { setCard(null); setBookData(null); setPreview(null); setBookPreview(null); setError(__t("解析失败：") + (err as Error).message); }
  }
  async function doImport() {
    if (mode === "ccv3" && !card) return; if (mode === "worldbook" && !bookData) return;
    setBusy(true); setError("");
    try {
      if (mode === "ccv3") { const r = await api.importCcv3(scriptId, card, sceneId, preview?.icon); showToast(__t("已导入 ") + r.character.name + __t(" · 设定条目 ") + r.loreCount + __t(" 条")); }
      else { const r = await api.importWorldbook(scriptId, bookData); showToast(__t("已导入世界书 · 设定条目 ") + r.loreCount + __t(" 条")); }
      await onImported(); onClose();
    } catch (err) { setError(__t("导入失败：") + (err as Error).message); } finally { setBusy(false); }
  }
  return (
    <Modal wide title={__t("导入资料")} sub={__t("CCv3 角色卡（JSON / PNG / CHARX）或世界书 JSON · 按公开规范独立解析 · 只转换一次")} onClose={onClose}
      footer={<><button className="btn ghost" type="button" onClick={onClose}>{__t("取消")}</button><button className="btn primary" type="button" disabled={busy || (mode === "ccv3" ? !card : !bookData)} onClick={() => void doImport()}>{busy ? __t("导入中…") : mode === "ccv3" ? __t("导入角色并创建初始状态") : __t("导入世界书到设定库")}</button></>}>
      <div className="manage-tabs" role="tablist" aria-label={__t("导入类型")}>
        <button className="rail-tab" type="button" role="tab" aria-selected={mode === "ccv3"} onClick={() => switchMode("ccv3")}>{__t("CCv3 角色卡")}</button>
        <button className="rail-tab" type="button" role="tab" aria-selected={mode === "worldbook"} onClick={() => switchMode("worldbook")}>{__t("世界书 JSON")}</button>
      </div>
      <label className="dropzone" style={{ cursor: "pointer", position: "relative" }}>
        <input type="file" accept={mode === "ccv3" ? ".json,.png,.charx,application/json,image/png,application/zip" : ".json,application/json"} style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e) => void onFile(e)} aria-label={mode === "ccv3" ? __t("选择 CCv3 角色卡文件（JSON / PNG / CHARX）") : __t("选择世界书 JSON 文件")} />
        <span className="drop-eye" aria-hidden="true"><Icon name="upload" /></span>
        <strong>{fileName || (mode === "ccv3" ? __t("把 CCv3 角色卡（JSON / PNG / CHARX）拖到这里") : __t("把世界书 JSON 拖到这里"))}</strong>
        <span>{__t("或点击选择文件（CCv3 角色卡支持 .json / .png / .charx；世界书支持 .json）· 解析在本机完成")}</span>
      </label>
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      {preview ? <div className="import-result show"><div><b>{__t("解析预览：{0}", [preview.name])}</b>{preview.format ? <span className="pill plain" style={{ marginLeft: "8px" }}>{preview.format}</span> : null}</div>{safeImageSrc(preview.icon) ? <img src={safeImageSrc(preview.icon)} alt={__t("角色卡图标预览")} style={{ width: "56px", height: "56px", borderRadius: "10px", objectFit: "cover", margin: "6px 0" }} /> : null}<ul><li>{__t("角色档案 1 个 → 初始状态卡（alive / 首场地 / 目标：{0}）", [preview.description || "—"])}</li><li>{__t("设定条目 {0}条 → 设定库（默认不常驻，按场次检索）", [preview.loreCount])}</li></ul>{preview.note ? <div className="help" style={{ marginTop: "6px" }}>{preview.note}</div> : null}<div className="help" style={{ marginTop: "8px" }}>{__t("解析按公开 CCv3 规范独立实现，不拷贝外部项目的解析代码或示例卡；导入后生成初始事件（source: user），可撤销。")}</div></div> : null}
      {bookPreview ? <div className="import-result show"><div><b>{__t("解析预览：世界书")}</b></div><ul><li>{__t("可导入设定条目 {0}条 → 设定库（enabled=false 的条目会跳过）", [bookPreview.count])}</li><li>{__t("关键词与常驻标记按公开世界书 JSON 格式读取；不拷贝任何外部示例数据。")}</li></ul></div> : null}
    </Modal>
  );
}
function AutoRunElapsed({ since }: { since: number }) {
  const [sec, setSec] = useState(() => Math.max(0, Math.floor((Date.now() - since) / 1000)));
  useEffect(() => {
    const tick = () => setSec(Math.max(0, Math.floor((Date.now() - since) / 1000)));
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [since]);
  return <>{__t("已等待 {0} 秒", [sec])}</>;
}

function AutoRunNotice({ scriptId, sceneId, sceneTitle, isPlayerView, onClose, onChanged, onLivePreview }: { scriptId: string; sceneId: string; sceneTitle: string; isPlayerView: boolean; onClose: () => void; onChanged: () => Promise<void> | void; onLivePreview: (preview: string) => void }) {
  const api = useApi();
  const [maxTurns, setMaxTurns] = useState(3);
  const [stopOnGoal, setStopOnGoal] = useState(true);
  const [phase, setPhase] = useState<"setup" | "running" | "done">("setup");
  const [runId, setRunId] = useState("");
  const [current, setCurrent] = useState(0);
  const [turnsRun, setTurnsRun] = useState(0);
  const [stopReason, setStopReason] = useState("");
  const [goalHint, setGoalHint] = useState<WrapHintResult | null>(null);
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState(false);
  const [livePreview, setLivePreview] = useState("");
  const [stagePhase, setStagePhase] = useState("");
  const [phaseSince, setPhaseSince] = useState(0);
  const runningRef = useRef(false);
  const runIdRef = useRef("");
  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  // StrictMode 开发模式会 mount → cleanup → remount：setup 里必须重置 true；卸载时中止在途 SSE。
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; try { abortRef.current?.abort(); } catch { /* ignore */ } abortRef.current = null; };
  }, []);
  useEffect(() => () => { onLivePreview(""); }, [onLivePreview]);
  function updateLivePreview(preview: string) { setLivePreview(preview); onLivePreview(preview); }
  async function stopRun() {
    if (!runningRef.current || !runIdRef.current || stopping) return;
    setStopping(true);
    try { await api.stopAutoRun(scriptId, runIdRef.current); } catch { /* 可能已经自然结束 */ }
    finally { if (mountedRef.current) setStopping(false); }
  }
  async function startRun() {
    if (runningRef.current) return;
    setPhase("running"); setError(""); setStopReason(""); setGoalHint(null); setCurrent(0); setTurnsRun(0); setRunId(""); runIdRef.current = ""; runningRef.current = true; setStagePhase(""); setPhaseSince(Date.now()); updateLivePreview("");
    let stopped = false;
    try { abortRef.current?.abort(); } catch { /* ignore */ }
    const ctrl = new AbortController(); abortRef.current = ctrl;
    try {
      await api.postAutoRun(scriptId, { sceneId, maxTurns, stopOnGoal, view: isPlayerView ? "player" : "director" }, (ev, data) => {
        if (!mountedRef.current) return;
        if (ev === "start") { runIdRef.current = String(data.runId || ""); setRunId(runIdRef.current); }
        else if (ev === "stage-preview") { updateLivePreview(String(data.preview || "")); }
        else if (ev === "phase") { const ph = String(data.phase || ""); setStagePhase(ph); setPhaseSince(Date.now()); if (ph === "stage") updateLivePreview(""); }
        else if (ev === "turn") { setCurrent(Number(data.index || 0)); setTurnsRun(Number(data.index || 0)); setStagePhase(""); setPhaseSince(Date.now()); updateLivePreview(""); void Promise.resolve(onChanged()).catch(() => undefined); }
        else if (ev === "stop") { stopped = true; runningRef.current = false; setPhase("done"); setStagePhase(""); setPhaseSince(0); updateLivePreview(""); setTurnsRun(Number(data.turnsRun || 0)); setStopReason(String(data.reason || "")); if (data.goalHint) setGoalHint(data.goalHint as WrapHintResult); if (data.error) setError(String(data.error)); void Promise.resolve(onChanged()).catch(() => undefined); }
      }, { signal: ctrl.signal });
      if (abortRef.current === ctrl) abortRef.current = null;
      if (!stopped && runningRef.current) { runningRef.current = false; if (mountedRef.current) { setPhase("done"); setStagePhase(""); setPhaseSince(0); updateLivePreview(""); } }
    } catch (e) {
      if (abortRef.current === ctrl) abortRef.current = null;
      runningRef.current = false;
      if (mountedRef.current) { setStagePhase(""); setPhaseSince(0); updateLivePreview(""); if (!isAbortError(e)) setError(__t("自动演出失败：") + (e as Error).message); setPhase("done"); }
    }
  }
  const reasonText = stopReason === "goal" ? __t("场景目标已达成，可考虑收尾") : stopReason === "max" ? __t("已按设定的回合数完成") : stopReason === "aborted" ? __t("已按你的操作提前结束") : stopReason === "scene-done" ? __t("本场已结束") : stopReason === "error" ? __t("本轮未能完成") : stopReason;
  const phaseLabel = stagePhase === "strict" ? __t("严格知识模式：按角色分别生成对白…") : stagePhase === "scribe" ? __t("主演出完成，场记校验中…") : stagePhase === "wrap-hint" ? __t("正在评估是否可收尾…") : stagePhase === "stage" ? __t("主演出流式生成中…") : "";
  return (
    <section className="auto-run-notice" role="region" aria-label={__t("连续自动演出")}>
      <div className="auto-run-head">
        <div>
          <div className="auto-run-title">{__t("连续自动演出")}</div>
          <div className="auto-run-sub">{sceneTitle + __t(" · AI 连演数回合；硬停止：最大回合 / 场景目标达成 / 用户打断")}</div>
        </div>
        {phase !== "running" ? <button className="iconbtn" type="button" aria-label={__t("关闭")} onClick={onClose}><Icon name="x" sm /></button> : null}
      </div>
      <div className="auto-run-body">
        {phase === "setup" ? (<div>
          <div className="field"><label htmlFor="autoMaxTurns">{__t("最大回合数（硬停止）")}</label>
            <SelectCombo id="autoMaxTurns" ariaLabel={__t("自动演出最大回合数")} value={String(maxTurns)} options={[1, 2, 3, 4, 5].map(n => ({ value: String(n), label: __t("{0}回合", [n]) }))} onChange={(v) => setMaxTurns(Number(v))} />
            <div className="help">{__t("达到上限立即停止，不会再发起下一回合（可选 1–5）。")}</div></div>
          <div className="field"><span className="flabel">{__t("停止条件")}</span>
            <label className="check-row"><input type="checkbox" checked={stopOnGoal} onChange={(e) => setStopOnGoal(e.target.checked)} aria-label={__t("可收尾建议返回可收尾时停止")} /><span>{__t("场景目标达成：除最后一回合外，每回合后调用可收尾建议，若返回「可考虑收尾」则停止（不会自动结束本场；受每场 3 次评估上限影响）")}</span></label>
            <div className="help">{__t("其他硬停止：用户点击「停止自动演出」、回合失败 / 未通过校验、本场已结束或不可用。自动回合的说者固定为导演指令，不会替你的角色发言；每回合正常写入历史与事件，可用回退 / 分支 / 回合编辑处理。开启严格知识模式时会自动按角色分别调用。")}</div></div>
        </div>) : phase === "running" ? (<div>
          <div className="auto-run-progress" role="status" aria-live="polite"><span className="spinner" aria-hidden="true"></span>{__t("正在自动演出：第 {0}/{1}回合…（已完成 {2}回合）", [current || 1, maxTurns, turnsRun])}</div>
          {phaseLabel ? <div className="help" style={{ marginTop: "4px" }}>{phaseLabel}{phaseSince ? <span className="auto-run-elapsed"> · <AutoRunElapsed since={phaseSince} /></span> : null}</div> : null}
          {livePreview ? <div className="auto-run-live" aria-live="polite"><div className="auto-run-live-head">{__t("实时草稿 · 整段校验通过后写入历史")}</div><pre className="auto-run-live-text">{livePreview}</pre></div> : null}
          <div className="insp-note">{__t("点击「停止自动演出」后不会再开始下一回合；当前进行中的回合可能仍会完成并写入历史。关闭通知在运行中等同于停止，不会直接关闭。")}</div>
          <div className="help" style={{ marginTop: "8px" }}>{__t("运行 ID：{0}· 每个回合完成后舞台会刷新。", [runId || __t("等待开始…")])}</div>
        </div>) : (<div>
          <div className="auto-run-result">
            <strong>{__t("已完成 {0}回合", [turnsRun])}</strong>
            {reasonText ? <span>{reasonText}</span> : null}
          </div>
          {goalHint ? <div className="wrap-hint ready" style={{ marginTop: "10px" }}><div className="wrap-hint-head"><strong>{__t("可考虑收尾")}</strong><span className="pill plain">{goalHint.cached ? __t("缓存 · 未再次评估") : __t("第 ") + goalHint.count + "/" + goalHint.maxHints + __t(" 次评估")}</span></div><p className="wrap-hint-reason">{goalHint.hint.reason}</p>{goalHint.hint.evidence ? <p className="wrap-hint-evidence">{__t("依据：{0}", [goalHint.hint.evidence])}</p> : null}<p className="wrap-hint-note">{__t("本场未自动结束；如需收尾，请关闭此通知后在舞台点击「结束本场」并确认。")}</p></div> : null}
          {error ? <div className="error-banner" role="alert" style={{ marginTop: "10px" }}>{error}</div> : null}
          {!error && stopReason !== "error" ? <div className="insp-note" style={{ marginTop: "10px" }}>{__t("已完成的回合已写入历史与事件；可以继续在舞台游玩，或用回退 / 分支 / 回合编辑调整。")}</div> : null}
        </div>)}
      </div>
      <div className="auto-run-actions">
        {phase === "setup"
          ? <><button className="btn ghost" type="button" onClick={onClose}>{__t("取消")}</button><button className="btn primary" type="button" onClick={() => void startRun()}>{__t("开始自动演出")}</button></>
          : phase === "running"
            ? <button className="btn primary" type="button" disabled={stopping} onClick={() => void stopRun()}>{stopping ? __t("正在停止…") : __t("停止自动演出")}</button>
            : <button className="btn primary" type="button" onClick={onClose}>{__t("关闭")}</button>}
      </div>
    </section>
  );
}

const KNOWN_FACTS_PREVIEW = 3;
/** 角色卡「已知」事实：独立分区、逐条列出；超过预览条数时折叠，展开/收起状态按角色卡本地保存（不写库）。 */
function KnownFacts({ facts }: { facts: string[] }) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? facts : facts.slice(0, KNOWN_FACTS_PREVIEW);
  return (
    <div className="char-known">
      <div className="char-known-head">
        <span className="k">{__t("已知")}</span>
        <span className="char-known-count">{__t("{0}条", [facts.length])}</span>
        {facts.length > KNOWN_FACTS_PREVIEW ? <button type="button" className="char-known-toggle" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? __t("收起") : __t("展开全部（{0} 条）", [facts.length])}</button> : null}
      </div>
      <ul className="char-known-list" aria-label={__t("已知")}>
        {shown.map((f, i) => <li key={i}>{f}</li>)}
      </ul>
    </div>
  );
}

export function App() {
  const [scripts, setScripts] = useState<ScriptListItem[]>([]);
  const [scriptId, setScriptId] = useState<string>("");
  const [snap, setSnap] = useState<ScriptSnapshot | null>(null);
  const [sceneId, setSceneId] = useState<string>("");
  const [theme, setTheme] = useState<"night" | "paper">(() => { try { return localStorage.getItem("lsp-theme") === "paper" ? "paper" : "night"; } catch { return "night"; } });
  const [lang, setLangUi] = useState<Lang>(() => getLang());
  const [railOpen, setRailOpen] = useState(false);
  const [railTab, setRailTab] = useState<"roles" | "lore" | "threads" | "inner">("roles");
  const [railWidth, setRailWidth] = useState<number>(() => { try { return parseStoredRailWidth(localStorage.getItem(RAIL_WIDTH_STORAGE_KEY)); } catch { return RAIL_WIDTH_DEFAULT; } });
  const [viewportW, setViewportW] = useState<number>(() => (typeof window === "undefined" ? 1440 : window.innerWidth));
  const [drawer, setDrawer] = useState<{ kind: "diff" | "inspector" | "events"; turnId?: string } | null>(null);
  const drawerRef = useRef<{ kind: "diff" | "inspector" | "events"; turnId?: string } | null>(null);
  const [unseenDiffTurnId, setUnseenDiffTurnId] = useState("");
  const [expandedReplaced, setExpandedReplaced] = useState<Record<string, boolean>>({});
  const [restartOpen, setRestartOpen] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [restartError, setRestartError] = useState("");
  const [dialog, setDialog] = useState<"settings" | "import" | "branches" | null>(null);
  const [toast, setToast] = useState("");
  const [speaker, setSpeaker] = useState("director");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyMessage, setBusyMessage] = useState("");
  const [stagePreview, setStagePreview] = useState("");
  const [autoRunPreview, setAutoRunPreview] = useState("");
  const [suggestionOptions, setSuggestionOptions] = useState<{ turnId: string; options: SuggestionOption[] } | null>(null);
  const [wrapHint, setWrapHint] = useState<{ scriptId: string; branchId: string; sceneId: string; result: WrapHintResult } | null>(null);
  const [wrapHintLoading, setWrapHintLoading] = useState(false);
  const [suggestionLoading, setSuggestionLoading] = useState(false);
  const [suggestionsOn, setSuggestionsOn] = useState<boolean>(() => { try { return localStorage.getItem("lsp-suggestions") !== "off"; } catch { return true; } });
  const [postprocessOn, setPostprocessOn] = useState<boolean>(() => { try { return localStorage.getItem("lsp-postprocess") !== "off"; } catch { return true; } });
  const [colorsOn, setColorsOn] = useState<boolean>(() => { try { return localStorage.getItem("lsp-colors") !== "off"; } catch { return true; } });
  const [composerMode, setComposerMode] = useState<"act" | "monologue">("act");
  const [multiInputOpen, setMultiInputOpen] = useState(false);
  const [inputParts, setInputParts] = useState<DraftInputPart[]>([]);
  const [focusPartId, setFocusPartId] = useState<number | null>(null);
  const inputPartSeq = useRef(0);
  const [monologues, setMonologues] = useState<InnerMonologue[]>([]);
  const [ambientOn, setAmbientOn] = useState(false);
  const [sceneTransition, setSceneTransition] = useState(0);
  const [error, setError] = useState("");
  const [mobileNav, setMobileNav] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [compactNav, setCompactNav] = useState(false);
  const [collapsedChapters, setCollapsedChapters] = useState<Record<string, boolean>>({});
  const [undoneOps, setUndoneOps] = useState<Record<string, boolean>>({});
  const [view, setView] = useState<"home" | "intro" | "stage" | "workshop">("home");
  const [introId, setIntroId] = useState("");
  const [homeCreating, setHomeCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ScriptListItem | null>(null);
  const [deletingScript, setDeletingScript] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [homeTitle, setHomeTitle] = useState("");
  const [homeModeFilter, setHomeModeFilter] = useState<"all" | "director" | "immersive">("all");
  const [homeImporting, setHomeImporting] = useState(false);
  const [scriptsLoaded, setScriptsLoaded] = useState(false);
  const [homeLoading, setHomeLoading] = useState(false);
  const [homeError, setHomeError] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("director");
  const [configuredBudget, setConfiguredBudget] = useState<number>(3500);
  const [configuredBudgetPlan, setConfiguredBudgetPlan] = useState<ContextBudgetPlan>(DEFAULT_CONTEXT_PLAN);
  const cardClickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewInitRef = useRef("");
  const [showEditor, setShowEditor] = useState(false);
  const [showAddChar, setShowAddChar] = useState(false);
  const [endSceneOpen, setEndSceneOpen] = useState(false);
  const [autoRunOpen, setAutoRunOpen] = useState(false);
  const [regenTurnId, setRegenTurnId] = useState<string | null>(null);
  const [branchId, setBranchId] = useState("");
  const [editTurnId, setEditTurnId] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const suggestionSeq = useRef(0);
  const quickSpeakerRef = useRef(-1);
  const autoRunNearBottomRef = useRef(true);
  const pendingStageScrollRef = useRef(false);
  const workareaRef = useRef<HTMLDivElement | null>(null);
  const railDragRef = useRef<{ pointerId: number; startX: number; startWidth: number; width: number } | null>(null);
  const ambientRef = useRef<{ stop: () => void } | null>(null);
  const ambientSceneKeyRef = useRef("");
  // 请求身份与取消：当前剧本 / 分支 / 场景用 ref 同步保存，异步回调必须校验上下文仍是发起时的值；
  // 所有 API 请求经 api 客户端显式带 X-Branch-Id，并在切剧本 / 分支 / 回首页时中止在途请求。
  const scriptIdRef = useRef("");
  const sceneIdRef = useRef("");
  const branchRef = useRef("");
  const ctxAbortRef = useRef<AbortController | null>(null);
  if (!ctxAbortRef.current) ctxAbortRef.current = new AbortController();
  const snapSeqRef = useRef(0);
  const snapAbortRef = useRef<AbortController | null>(null);
  const turnSeqRef = useRef(0);
  const turnAbortRef = useRef<AbortController | null>(null);
  const wrapSeqRef = useRef(0);
  const wrapAbortRef = useRef<AbortController | null>(null);
  const suggestionAbortRef = useRef<AbortController | null>(null);
  const api = useMemo(() => createApiClient(() => ({ branchId: branchRef.current, signal: ctxAbortRef.current?.signal })), []);

  function abortCtx() {
    try { ctxAbortRef.current?.abort(); } catch { /* ignore */ }
    ctxAbortRef.current = new AbortController();
  }
  function resetSnapshotInFlight() {
    snapSeqRef.current += 1;
    try { snapAbortRef.current?.abort(); } catch { /* ignore */ }
    snapAbortRef.current = null;
  }
  function cancelActiveTurn() {
    turnSeqRef.current += 1;
    try { turnAbortRef.current?.abort(); } catch { /* ignore */ }
    turnAbortRef.current = null;
    setBusy(false); setBusyMessage(""); setStagePreview("");
  }
  function setBranchNow(id: string) { branchRef.current = id; setBranchId(id); }
  function setScriptNow(id: string) { scriptIdRef.current = id; setScriptId(id); }
  function setSceneNow(id: string) { sceneIdRef.current = id; setSceneId(id); }
  const railWidthApplied = clampRailWidth(railWidth, viewportW);
  function persistPref(patch: Partial<UiPreferences>) {
    void updatePreferences(api, patch).catch((e: Error) => showToast(__t("保存设置失败：") + e.message));
  }
  function changeTheme(next: "night" | "paper") {
    setTheme(next);
    try { localStorage.setItem("lsp-theme", next); } catch { /* ignore */ }
    persistPref({ theme: next });
  }
  /** 提交状态栏宽度：夹到当前视口可用范围，并写入 localStorage / 服务端偏好。 */
  function commitRailWidth(next: number) {
    const w = clampRailWidth(next, typeof window === "undefined" ? viewportW : window.innerWidth);
    setRailWidth(w);
    try { localStorage.setItem(RAIL_WIDTH_STORAGE_KEY, String(w)); } catch { /* ignore */ }
    persistPref({ railWidth: w });
  }
  function onRailResizeStart(e: ReactPointerEvent<HTMLDivElement>) {
    if (typeof window === "undefined" || window.innerWidth <= 1240) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    railDragRef.current = { pointerId: e.pointerId, startX: e.clientX, startWidth: railWidthApplied, width: railWidthApplied };
    document.body.classList.add("rail-resizing");
  }
  function onRailResizeMove(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = railDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const next = clampRailWidth(drag.startWidth + (drag.startX - e.clientX), window.innerWidth);
    drag.width = next;
    // 拖动中直接写 CSS 变量（不触发整页 React 重渲染），松手后一次性落状态与 localStorage。
    workareaRef.current?.style.setProperty("--rail-width", next + "px");
  }
  function onRailResizeEnd(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = railDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    railDragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    document.body.classList.remove("rail-resizing");
    commitRailWidth(drag.width);
  }
  /** 立即把舞台滚到最新内容（临时覆盖 CSS 的平滑滚动，避免流式草稿跟随滞后）。 */
  function scrollStageToBottom() {
    const el = document.getElementById("stageScroll");
    if (!el) return;
    const prev = el.style.scrollBehavior;
    el.style.scrollBehavior = "auto";
    el.scrollTop = el.scrollHeight;
    el.style.scrollBehavior = prev;
    autoRunNearBottomRef.current = true;
  }

  async function reloadScripts() {
    setHomeError(""); setHomeLoading(true);
    try { const d = await api.scripts(); setScripts(d.scripts); setScriptsLoaded(true); }
    catch (e) { if (isAbortError(e)) return; setHomeError(__t("加载剧本列表失败：") + (e as Error).message); setScriptsLoaded(true); }
    finally { setHomeLoading(false); }
  }
  function enterStage(id: string) {
    const same = id === scriptIdRef.current;
    abortCtx(); cancelActiveTurn(); resetSnapshotInFlight(); resetSuggestions(); resetWrapHint();
    viewInitRef.current = "";
    autoRunNearBottomRef.current = true; pendingStageScrollRef.current = true;
    stopAmbientPlayback(); setAmbientOn(false); ambientSceneKeyRef.current = "";
    setComposerMode("act"); setMonologues([]); setInput(""); setInputParts([]); setMultiInputOpen(false); setFocusPartId(null); setStagePreview(""); setError("");
    if (!same) { setSnap(null); setSceneNow(""); }
    setBranchNow(""); setEditTurnId(null);
    setScriptNow(id); setDrawer(null); setDialog(null); setAutoRunOpen(false); setRailOpen(false); setMobileNav(false); setView("stage"); setUnseenDiffTurnId("");
    if (same) void loadSnapshot(id, "").catch(handleSnapshotLoadError);
  }
  function goHome() {
    autoRunNearBottomRef.current = true; pendingStageScrollRef.current = false;
    abortCtx(); cancelActiveTurn(); resetSnapshotInFlight(); resetSuggestions(); resetWrapHint();
    stopAmbientPlayback(); setAmbientOn(false); ambientSceneKeyRef.current = "";
    setBranchNow(""); setEditTurnId(null);
    setInput(""); setInputParts([]); setMultiInputOpen(false); setFocusPartId(null); setStagePreview(""); setError("");
    setView("home"); setIntroId(""); setDrawer(null); setAutoRunOpen(false); setRailOpen(false); setMobileNav(false); setDialog(null); setUnseenDiffTurnId("");
    if (cardClickTimer.current) { clearTimeout(cardClickTimer.current); cardClickTimer.current = null; }
    void reloadScripts();
  }
  function handleSnapshotLoadError(e: unknown) {
    if (isAbortError(e)) return;
    setError(__t("加载剧本失败：") + (e as Error).message);
  }
  function onCardClick(s: ScriptListItem) {
    if (cardClickTimer.current) clearTimeout(cardClickTimer.current);
    cardClickTimer.current = setTimeout(() => { cardClickTimer.current = null; setIntroId(s.id); setView("intro"); }, 280);
  }
  function onCardDoubleClick(s: ScriptListItem) {
    if (cardClickTimer.current) { clearTimeout(cardClickTimer.current); cardClickTimer.current = null; }
    enterStage(s.id);
  }
  async function createScriptFromHome(template: "blank" | "demo") {
    try { const title = homeTitle.trim() || (template === "blank" ? __t("未命名剧本") : __t("演示剧本")); const r = await api.createScript(title, template); await reloadScripts(); setHomeCreating(false); setHomeTitle(""); showToast(template === "blank" ? __t("已新建空白剧本") : __t("已新建演示剧本")); enterStage(r.scriptId); }
    catch (e) { showToast(__t("新建失败：") + (e as Error).message); }
  }
  async function confirmDeleteScript() {
    const target = deleteTarget;
    if (!target || deletingScript) return;
    setDeletingScript(true); setDeleteError("");
    try {
      await api.deleteScript(target.id);
      await reloadScripts();
      if (introId === target.id) { setIntroId(""); setView("home"); }
      setDeleteTarget(null);
      showToast(__t("已删除剧本《{0}》", [target.title]));
    } catch (e) {
      if (!isAbortError(e)) setDeleteError(__t("删除失败：") + (e as Error).message);
    } finally { setDeletingScript(false); }
  }
  async function importScriptFromHome(file: File | null, input?: HTMLInputElement) {
    if (!file) return;
    if (file.size > 32 * 1024 * 1024) { showToast(__t("文件过大（上限 32MB）")); if (input) input.value = ""; return; }
    setHomeImporting(true);
    try {
      const r = await api.importScriptPackage(file); await reloadScripts(); setHomeModeFilter("all");
      const extra = r.userPlaceholder && r.userPlaceholder.used && r.userPlaceholder.name ? __t("（已将 {{USER}} 替换为「{0}」）", [r.userPlaceholder.name]) : "";
      showToast(__t("已导入剧本包：") + r.title + extra);
    } catch (e) { if (!isAbortError(e)) showToast(__t("导入失败：") + (e as Error).message); }
    finally { setHomeImporting(false); if (input) input.value = ""; }
  }
  function showToast(msg: string) {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 3000);
  }
  function changeLang(next: Lang) {
    if (next === lang) return;
    applyLanguage(next); setLangUi(next);
    try { localStorage.setItem("lsp-lang", next); } catch { /* ignore */ }
    persistPref({ lang: next });
    showToast(next === "en" ? "Switched to English" : "已切换为中文");
  }
  useEffect(() => { applyLanguage(lang); try { document.title = lang === "en" ? "Living Stage · Interactive Narrative" : "幕间 · Living Stage"; } catch { /* ignore */ } }, [lang]);
  // 自动演出 / 手动回合实时草稿：用户本来就在底部附近时，随草稿增长自动贴底滚动（即时，不做平滑动画以免跟不上内容增长）。
  useEffect(() => {
    if ((!autoRunPreview && !stagePreview) || !autoRunNearBottomRef.current) return;
    scrollStageToBottom();
  }, [autoRunPreview, stagePreview]);
  // 进入舞台 / 切场 / 切分支 / 新回合写入后的快照更新：消费 pending 标记，在 DOM 提交后立即滚到最新内容。
  useLayoutEffect(() => {
    if (view !== "stage" || !pendingStageScrollRef.current) return;
    pendingStageScrollRef.current = false;
    scrollStageToBottom();
  }, [view, snap, sceneId]);
  /** 加载快照：请求令牌（序号）+ scriptId/branchId 校验；旧剧本/旧分支/被取消的响应一律丢弃，不覆盖当前视图。 */
  async function loadSnapshot(id: string, branch?: string): Promise<ScriptSnapshot | null> {
    if (scriptIdRef.current !== id) return null; // 旧剧本的刷新请求（旧回合 / 旧操作回调）不再影响当前视图
    const mySeq = ++snapSeqRef.current;
    try { snapAbortRef.current?.abort(); } catch { /* ignore */ }
    const ctrl = new AbortController(); snapAbortRef.current = ctrl;
    const useBranch = branch !== undefined ? branch : branchRef.current;
    try {
      const s = await api.snapshot(id, { branchId: useBranch, signal: ctrl.signal });
      if (mySeq !== snapSeqRef.current || scriptIdRef.current !== id) return null;
      if (useBranch && s.branchId && s.branchId !== useBranch) return null; // 期间已切到别的分支
      setBranchNow(s.branchId || "");
      // 用户原本在底部附近（或刚进入 / 切换上下文，已重置为 true）时，快照刷新后贴到最新回合并重置视口。
      if (autoRunNearBottomRef.current) pendingStageScrollRef.current = true;
      if (viewInitRef.current !== id) { viewInitRef.current = id; setViewMode(defaultViewMode(s.script, s.characters)); }
      setSnap(s);
      const nextScene = s.scenes.some(x => x.id === sceneIdRef.current) ? sceneIdRef.current : (s.scenes[0]?.id || "");
      setSceneNow(nextScene);
      return s;
    } catch (e) {
      if (isAbortError(e) || mySeq !== snapSeqRef.current) return null;
      throw e;
    }
  }
  async function selectBranch(nextBranchId: string) {
    const prev = branchRef.current;
    const id = scriptIdRef.current;
    if (!id) return;
    abortCtx(); cancelActiveTurn(); resetSnapshotInFlight(); resetSuggestions(); resetWrapHint();
    setInput(""); setInputParts([]); setMultiInputOpen(false); setFocusPartId(null); setStagePreview(""); setError("");
    setDialog(null); setDrawer(null); setEditTurnId(null); setAutoRunOpen(false); setUnseenDiffTurnId("");
    autoRunNearBottomRef.current = true; pendingStageScrollRef.current = true;
    setBranchNow(nextBranchId);
    try {
      const s = await loadSnapshot(id, nextBranchId);
      if (s) showToast(__t("已切换分支"));
    } catch (e) {
      if (isAbortError(e)) return;
      setBranchNow(prev);
      try { await loadSnapshot(id, prev); } catch { /* 保留旧快照 */ }
      if (scriptIdRef.current === id) showToast(__t("切换分支失败：") + (e as Error).message);
    }
  }
  useEffect(() => { void reloadScripts(); }, []);
  useEffect(() => {
    let alive = true;
    api.getSettings().then((s: ModelSettingsPublic) => {
      if (!alive) return;
      if (typeof s.contextBudget === "number") setConfiguredBudget(s.contextBudget);
      if (s.contextBudgetPlan) setConfiguredBudgetPlan(s.contextBudgetPlan);
    }).catch(() => { /* 读取失败时沿用默认显示 */ });
    return () => { alive = false; };
  }, []);
  useEffect(() => { if (!scriptId) return; loadSnapshot(scriptId, "").catch(handleSnapshotLoadError); }, [scriptId]);
  useEffect(() => {
    let alive = true;
    loadPreferences(api).then((prefs) => {
      if (!alive) return;
      setTheme(prefs.theme);
      applyLanguage(prefs.lang); setLangUi(prefs.lang);
      setSuggestionsOn(prefs.suggestions);
      setPostprocessOn(prefs.postprocess);
      setColorsOn(prefs.colors);
      if (prefs.railWidth != null) setRailWidth(prefs.railWidth);
    }).catch(() => { /* 读取失败时沿用本机缓存 */ });
    return () => { alive = false; };
  }, []);
  useEffect(() => { document.documentElement.setAttribute("data-theme", theme); try { localStorage.setItem("lsp-theme", theme); } catch { /* ignore */ } }, [theme]);
  useEffect(() => {
    const on = () => { const w = window.innerWidth; setViewportW(w); setNarrow(w <= 1240); setCompactNav(w <= 940); };
    on(); window.addEventListener("resize", on); return () => window.removeEventListener("resize", on);
  }, []);
  useEffect(() => () => {
    // 真正卸载时中止在途请求；StrictMode 开发模式会 cleanup 后立刻 remount，必须换新的 AbortController，避免后续请求带着已中止 signal。
    try { ctxAbortRef.current?.abort(); } catch { /* ignore */ }
    try { turnAbortRef.current?.abort(); } catch { /* ignore */ }
    try { snapAbortRef.current?.abort(); } catch { /* ignore */ }
    ctxAbortRef.current = new AbortController();
  }, []);
  useEffect(() => { drawerRef.current = drawer; }, [drawer]);
  useEffect(() => { setUnseenDiffTurnId(""); }, [scriptId, sceneId, branchId]);
  useEffect(() => { document.body.classList.toggle("show-state", railOpen); return () => { document.body.classList.remove("show-state"); }; }, [railOpen]);
  useEffect(() => () => { document.body.classList.remove("rail-resizing"); }, []);
  useEffect(() => { document.body.classList.toggle("show-nav", mobileNav); return () => { document.body.classList.remove("show-nav"); }; }, [mobileNav]);

  // 抽屉焦点管理 + Esc
  useEffect(() => {
    if (!drawer) return;
    const el = document.getElementById(drawer.kind === "diff" ? "drawer-diff" : drawer.kind === "events" ? "drawer-events" : "drawer-inspector");
    const prev = document.activeElement as HTMLElement | null;
    const closeBtn = el ? el.querySelector("[data-close-drawer]") as HTMLElement | null : null;
    if (closeBtn) closeBtn.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); setDrawer(null); return; }
      if (e.key !== "Tab" || !el) return;
      const fs = Array.from(el.querySelectorAll<HTMLElement>("button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")).filter(x => x.offsetParent !== null);
      if (!fs.length) return;
      const first = fs[0]!; const last = fs[fs.length - 1]!;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); if (prev && prev.focus) prev.focus(); };
  }, [drawer]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || drawer) return;
      if (document.querySelector("dialog[open]")) return;
      if (mobileNav) setMobileNav(false); else if (railOpen) setRailOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer, mobileNav, railOpen]);

  const scenes = snap?.scenes || [];
  const chapters = snap?.chapters || [];
  const scene: SceneSnapshot | null = scenes.find(s => s.id === sceneId) || scenes[0] || null;
  const characters: CharacterSnapshot[] = snap?.characters || [];
  const characterMap = new Map<string, CharacterSnapshot>(characters.map(c => [c.id, c]));
  const locations = snap?.locations || [];
  const locationMap = new Map<string, string>(locations.map(l => [l.id, l.name]));
  const facts = snap?.facts || [];
  const factMap = new Map<string, string>(facts.map(f => [f.id, f.content]));
  const threads = snap?.threads || [];
  const lore = snap?.lore || [];
  const cast = scene?.cast || [];
  const onstage = cast.map(id => characterMap.get(id)).filter((c): c is CharacterSnapshot => !!c);
  const others = characters.filter(c => !cast.includes(c.id));
  const sceneTurns = (snap?.turns || []).filter(t => t.sceneId === scene?.id);
  const latestTurn: TurnSnapshot | null = sceneTurns.length ? sceneTurns[sceneTurns.length - 1]! : null;
  const manifest: any = latestTurn?.manifest || null;
  // 顶栏 / 输入区始终显示「当前生效的配置预算」；旧回合 manifest 只用于已用 token 与检查器历史明细。
  const budget: ContextBudgetPlan = configuredBudgetPlan && configuredBudgetPlan.total === configuredBudget ? configuredBudgetPlan : { ...DEFAULT_CONTEXT_PLAN, total: configuredBudget };
  const usedTokens: number = manifest?.totalTokens || 0;
  const chapter = chapters.find(c => c.id === scene?.chapterId) || null;
  const sceneOrdinal = chapter ? Math.max(1, scenes.filter(s => s.chapterId === chapter.id).findIndex(s => s.id === scene?.id) + 1) : 1;
  const playerId = snap?.script?.playerCharacterId || "";
  const myCharacter = playerId ? characterMap.get(playerId) : undefined;
  const isPlayerView = resolvePlayerView(viewMode, { playerCharacterId: playerId }, characters);
  const factsForView = visibleFactsForView(facts, isPlayerView, playerId, characters);
  const threadsForView = visibleThreadsForView(threads, isPlayerView);
  const othersForView = visibleOthersForView(others, isPlayerView);
  const playerInCast = !!playerId && cast.includes(playerId);
  const branches = snap?.branches || [];
  const mainBranchId = snap?.mainBranchId || "";
  const currentBranchName = branchId && mainBranchId && branchId !== mainBranchId ? (branches.find(b => b.id === branchId)?.name || __t("分支")) : __t("主线");
  const speakerOptions = [
    { id: "director", label: __t("导演指令"), mine: false },
    { id: "narrator", label: __t("旁白"), mine: false },
    ...(playerInCast ? [{ id: playerId, label: __t("我 · ") + (characterMap.get(playerId)?.name || playerId), mine: true }] : []),
    ...cast.filter(id => id !== playerId).map(id => ({ id, label: __t("扮演 ") + (characterMap.get(id)?.name || id), mine: false })),
  ];
  const introItem = scripts.find(s => s.id === introId) || null;
  const sceneDone = scene?.state === "done";
  const sceneBgImage = backgroundImageFor(scene?.background);
  const chapterBgImage = backgroundImageFor(chapter?.background);
  const stageAmbient = isAmbientPreset(scene?.ambient) ? scene!.ambient! : "";
  const ambientActive = ambientOn && view === "stage" && !!stageAmbient;
  const showScrim = !!drawer || mobileNav || (railOpen && narrow);
  const latestTurnOk = !!latestTurn && ((latestTurn.stateResult?.status || "ok") === "ok");
  const scriptSuggestionsEnabled = snap?.script?.suggestionsEnabled !== false;
  const canSuggest = scriptSuggestionsEnabled && suggestionsOn && !!myCharacter && !!playerId && playerInCast && !sceneDone && latestTurnOk;
  const showSuggestionBox = canSuggest && (suggestionLoading || (!!suggestionOptions && suggestionOptions.turnId === latestTurn?.id && suggestionOptions.options.length > 0));
  const composerIsMonologue = composerMode === "monologue" && !!myCharacter;
  const partCharFallback = playerInCast ? playerId : (cast.find(id => id !== playerId) || cast[0] || "");
  const basePartOptions = [
    ...(playerInCast ? [{ value: "character:" + playerId, label: __t("角色 · {0}（我）", [characterMap.get(playerId)?.name || playerId]) }] : []),
    ...cast.filter(id => !playerInCast || id !== playerId).map(id => ({ value: "character:" + id, label: __t("角色 · {0}", [characterMap.get(id)?.name || id]) })),
    { value: "action", label: __t("动作 / 环境") },
    { value: "narration", label: __t("旁白") },
    { value: "director", label: __t("导演指令") },
  ];
  function partKindValue(p: DraftInputPart): string { return p.kind === "character" ? "character:" + (p.characterId || "") : p.kind; }
  function partKindOptionsFor(p: DraftInputPart) {
    const v = partKindValue(p);
    if (p.kind === "character" && !basePartOptions.some(o => o.value === v)) {
      return [{ value: v, label: __t("角色 · {0}", [characterMap.get(p.characterId || "")?.name || p.characterId || "?"]) }, ...basePartOptions];
    }
    return basePartOptions;
  }
  function partPlaceholder(p: DraftInputPart): string {
    if (p.kind === "character") {
      const nm = characterMap.get(p.characterId || "")?.name || p.characterId || "";
      if (p.characterId === playerId) return __t("以 {0} 的身份说话或行动……（用户输入，AI 不会替 ta 接台词）", [nm]);
      return __t("以 {0} 的身份说话或行动……", [nm]);
    }
    if (p.kind === "action") return __t("描写场上动作、环境、光线与氛围……");
    if (p.kind === "narration") return __t("写一段希望入戏的旁白……");
    return __t("给 AI 的演出要求；只作为指导，不会原样念进正文……");
  }
  function partGroup(kind: TurnInputPartKind): string { return kind === "character" ? "char" : kind; }
  function newDraftPart(kind: TurnInputPartKind, characterId?: string, text = ""): DraftInputPart {
    return { id: ++inputPartSeq.current, kind, ...(kind === "character" ? { characterId: characterId || "" } : {}), text };
  }
  function speakerDraftKind(spk: string): { kind: TurnInputPartKind; characterId?: string } {
    if (spk === "director") return { kind: "director" };
    if (spk === "narrator") return { kind: "narration" };
    return { kind: "character", characterId: spk };
  }
  function nextDraftKind(parts: DraftInputPart[]): { kind: TurnInputPartKind; characterId?: string } {
    if (!parts.some(p => p.kind === "action")) return { kind: "action" };
    if (!parts.some(p => p.kind === "narration")) return { kind: "narration" };
    if (!parts.some(p => p.kind === "director")) return { kind: "director" };
    if (partCharFallback) return { kind: "character", characterId: partCharFallback };
    return { kind: "director" };
  }
  function openMultiInput() {
    setComposerMode("act");
    const text = input.trim();
    if (text) {
      const base = speakerDraftKind(speaker);
      const first = newDraftPart(base.kind, base.characterId, text);
      const next = nextDraftKind([first]);
      const second = newDraftPart(next.kind, next.characterId, "");
      setInputParts([first, second]); setInput(""); setFocusPartId(second.id);
    } else if (!inputParts.length) {
      const base = speakerDraftKind(speaker);
      const first = newDraftPart(base.kind, base.characterId, "");
      const next = nextDraftKind([first]);
      const second = newDraftPart(next.kind, next.characterId, "");
      setInputParts([first, second]); setFocusPartId(second.id);
    }
    setMultiInputOpen(true);
  }
  function addInputPart(): void {
    const next = nextDraftKind(inputParts);
    const part = newDraftPart(next.kind, next.characterId, "");
    setInputParts(prev => [...prev, part]);
    setFocusPartId(part.id);
  }
  function changePartType(id: number, value: string): void {
    const isChar = value.startsWith("character:");
    const kind: TurnInputPartKind = isChar ? "character" : value === "action" || value === "narration" || value === "director" ? value : "director";
    const characterId = isChar ? value.slice("character:".length) : undefined;
    setInputParts(prev => prev.map(p => p.id === id ? { id: p.id, kind, ...(kind === "character" ? { characterId } : {}), text: p.text } : p));
  }
  function moveInputPart(id: number, dir: -1 | 1): void {
    setInputParts(prev => {
      const i = prev.findIndex(p => p.id === id); const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = prev.slice(); const tmp = next[i]!; next[i] = next[j]!; next[j] = tmp;
      return next;
    });
  }
  function removeInputPart(id: number): void {
    const remaining = inputParts.filter(p => p.id !== id);
    if (!remaining.length) return;
    setInputParts(remaining);
    if (remaining[0]) setFocusPartId(remaining[0].id);
  }
  function draftInputParts(): TurnInputPart[] {
    return inputParts.map(p => ({ kind: p.kind, ...(p.kind === "character" ? { characterId: p.characterId || "" } : {}), text: p.text.trim() })).filter(p => p.text.length > 0);
  }
  useEffect(() => {
    if (!multiInputOpen) return;
    document.querySelectorAll<HTMLTextAreaElement>(".composer .seg-text").forEach(autoGrowTextarea);
  }, [multiInputOpen, inputParts]);
  useEffect(() => {
    if (focusPartId === null) return;
    const el = document.getElementById("part-text-" + focusPartId) as HTMLTextAreaElement | null;
    if (el) { el.focus(); autoGrowTextarea(el); }
    setFocusPartId(null);
  }, [focusPartId, inputParts]);
  useEffect(() => {
    let alive = true;
    if (!scriptId || !isPlayerView || !myCharacter) { setMonologues([]); return; }
    const ctrl = new AbortController();
    api.monologues(scriptId, { branchId: branchRef.current, signal: ctrl.signal })
      .then(r => { if (alive) setMonologues(r.monologues || []); })
      .catch((e) => { if (alive && !isAbortError(e)) setMonologues([]); });
    return () => { alive = false; ctrl.abort(); };
  }, [scriptId, branchId, myCharacter?.id, isPlayerView]);
  useEffect(() => { if (railTab === "inner" && !(isPlayerView && myCharacter)) setRailTab("roles"); }, [railTab, isPlayerView, myCharacter?.id]);
  useEffect(() => {
    if (view !== "stage" || !sceneId) return;
    setSceneTransition(v => v + 1);
    const t = setTimeout(() => setSceneTransition(0), 1700);
    return () => clearTimeout(t);
  }, [view, scriptId, sceneId]);
  useEffect(() => {
    if (view !== "stage" || !ambientOn) return;
    const key = (scene?.id || "") + "|" + (scene?.ambient || "");
    if (ambientSceneKeyRef.current === key) return;
    ambientSceneKeyRef.current = key;
    stopAmbientPlayback();
    if (stageAmbient) { const h = startAmbient(stageAmbient); if (h) ambientRef.current = h; }
  }, [ambientOn, view, scene?.id, scene?.ambient]);

  useEffect(() => {
    if (speaker !== "director" && speaker !== "narrator" && !cast.includes(speaker)) setSpeaker("director");
  }, [sceneId, snap]);

  function openRail(tab?: "roles" | "lore" | "threads" | "inner") {
    if (tab) setRailTab(tab);
    setRailOpen(true);
    if (narrow) setMobileNav(false);
  }
  function closeRail() { setRailOpen(false); }
  function openDiffDrawer(turnId: string) { setUnseenDiffTurnId(""); setDrawer({ kind: "diff", turnId }); }
  function handleTurnDiff(turnId: string, visibleCount: number) {
    if (drawerRef.current?.kind === "diff") { setUnseenDiffTurnId(""); setDrawer({ kind: "diff", turnId }); }
    else if (visibleCount > 0) setUnseenDiffTurnId(turnId);
  }
  function switchScript() {
    if (scripts.length <= 1) { showToast(__t("只有一个剧本")); return; }
    const idx = scripts.findIndex(s => s.id === scriptId);
    const next = scripts[(idx + 1) % scripts.length]!;
    autoRunNearBottomRef.current = true; pendingStageScrollRef.current = true;
    abortCtx(); cancelActiveTurn(); resetSnapshotInFlight(); resetSuggestions(); resetWrapHint();
    setInput(""); setInputParts([]); setMultiInputOpen(false); setFocusPartId(null); setStagePreview(""); setError("");
    setSceneNow(""); setBranchNow(""); setDrawer(null); setScriptNow(next.id);
  }
  async function confirmRestart() {
    const myScript = scriptIdRef.current;
    if (!myScript || restarting) return;
    setRestarting(true); setRestartError("");
    abortCtx(); cancelActiveTurn(); resetSnapshotInFlight(); resetSuggestions(); resetWrapHint();
    try {
      await api.resetScriptProgress(myScript, { branchId: "" });
      if (scriptIdRef.current !== myScript) return;
      setDrawer(null); setDialog(null); setEditTurnId(null); setRegenTurnId(null); setAutoRunOpen(false); setAutoRunPreview("");
      setInput(""); setInputParts([]); setMultiInputOpen(false); setFocusPartId(null);
      setExpandedReplaced({}); setUnseenDiffTurnId(""); setUndoneOps({}); setError(""); setStagePreview("");
      setSceneNow(""); setBranchNow("");
      await loadSnapshot(myScript, "");
      if (scriptIdRef.current !== myScript) return;
      setRestartOpen(false);
      showToast(__t("已重新开始：上下文与状态已清空"));
    } catch (e) {
      if (isAbortError(e)) return;
      setRestartError(__t("重新开始失败：") + (e as Error).message);
    } finally { setRestarting(false); }
  }
  async function promote(c: CharacterSnapshot) {
    const to = NEXT_TIER[c.tier];
    if (!to) { showToast(c.name + __t(" 已经是主演")); return; }
    const myScript = scriptIdRef.current;
    try {
      await api.promote(myScript, c.id, to);
      if (scriptIdRef.current !== myScript) return;
      await loadSnapshot(myScript);
      if (scriptIdRef.current === myScript) showToast(__t("已提升：") + c.name + " → " + __t(TIER_LABEL[to]));
    }
    catch (e) { if (isAbortError(e) || scriptIdRef.current !== myScript) return; showToast(__t("提升失败：") + (e as Error).message); }
  }
  async function recall(c: CharacterSnapshot) {
    if (!scene) return;
    const myScript = scriptIdRef.current;
    try {
      await api.recall(myScript, c.id, scene.id);
      if (scriptIdRef.current !== myScript) return;
      await loadSnapshot(myScript);
      if (scriptIdRef.current === myScript) showToast(__t("已召回 ") + c.name + __t(" 到本场"));
    }
    catch (e) { if (isAbortError(e) || scriptIdRef.current !== myScript) return; showToast(__t("召回失败：") + (e as Error).message); }
  }
  async function setMyCharacter(c: CharacterSnapshot | null) {
    const myScript = scriptIdRef.current;
    try {
      await api.updateScript(myScript, { playerCharacterId: c ? c.id : "" });
      if (scriptIdRef.current !== myScript) return;
      await loadSnapshot(myScript);
      resetSuggestions();
      await reloadScripts();
      if (scriptIdRef.current === myScript) showToast(c ? __t("已设为我的角色：") + c.name + __t("（只有你能扮演）") : __t("已取消我的角色"));
    } catch (e) { if (isAbortError(e) || scriptIdRef.current !== myScript) return; showToast(__t("设置我的角色失败：") + (e as Error).message); }
  }
  function toggleViewMode() {
    if (!snap) return;
    if (isPlayerView) {
      if (!window.confirm(__t("切换到导演视角（全知）会显示全部人物档案、线索备注与未公开事实，可能破坏沉浸体验。确定切换？"))) return;
      setViewMode("director"); showToast(__t("已切到导演视角（全知）"));
    } else {
      if (!myCharacter) { showToast(__t("先在「编辑剧本资料 → 剧本信息」设置「我的角色」，才能使用我的视角")); return; }
      if (!window.confirm(__t("切回我的视角后，只显示") + myCharacter.name + __t("已知的事实、线索与关系；未公开信息将被隐藏。确定切换？"))) return;
      setViewMode("player"); showToast(__t("已切到我的视角 · ") + myCharacter.name);
    }
  }
  function resetWrapHint() {
    wrapSeqRef.current += 1;
    try { wrapAbortRef.current?.abort(); } catch { /* ignore */ }
    wrapAbortRef.current = null;
    setWrapHint(null); setWrapHintLoading(false);
  }
  async function requestWrapHint() {
    if (!scriptId || !scene || sceneDone) return;
    const myScript = scriptIdRef.current, myBranch = branchRef.current, myScene = scene.id;
    const mySeq = ++wrapSeqRef.current;
    try { wrapAbortRef.current?.abort(); } catch { /* ignore */ }
    const ctrl = new AbortController(); wrapAbortRef.current = ctrl;
    setWrapHintLoading(true);
    try {
      const result = await api.wrapHint(myScript, myScene, { branchId: myBranch || undefined, signal: ctrl.signal });
      // 只有仍是同一剧本 + 同一分支 + 同一场次，且未被更新的请求/重置取代时才写入（防过期响应串到同名 s1）。
      if (mySeq !== wrapSeqRef.current || scriptIdRef.current !== myScript || branchRef.current !== myBranch || sceneIdRef.current !== myScene) return;
      setWrapHint({ scriptId: myScript, branchId: myBranch, sceneId: myScene, result });
      if (result.cached) showToast(result.cooldown || __t("已复用上次收尾建议")); else showToast(__t("收尾建议已生成（建议仅供参考，不会自动结束本场）"));
    } catch (e) {
      if (isAbortError(e) || mySeq !== wrapSeqRef.current) return;
      if (scriptIdRef.current === myScript && sceneIdRef.current === myScene) showToast(__t("收尾建议失败：") + (e as Error).message);
    }
    finally { if (mySeq === wrapSeqRef.current) { wrapAbortRef.current = null; setWrapHintLoading(false); } }
  }
  function resetSuggestions() {
    suggestionSeq.current += 1;
    try { suggestionAbortRef.current?.abort(); } catch { /* ignore */ }
    suggestionAbortRef.current = null;
    setSuggestionOptions(null);
    setSuggestionLoading(false);
  }
  function setSuggestionsEnabled(enabled: boolean) {
    setSuggestionsOn(enabled);
    try { localStorage.setItem("lsp-suggestions", enabled ? "on" : "off"); } catch { /* ignore */ }
    if (!enabled) resetSuggestions();
    persistPref({ suggestions: enabled });
  }
  function setPostprocess(enabled: boolean) {
    setPostprocessOn(enabled); try { localStorage.setItem("lsp-postprocess", enabled ? "on" : "off"); } catch { /* ignore */ }
    persistPref({ postprocess: enabled });
    showToast(enabled ? __t("输出后处理已开启") : __t("输出后处理已关闭（显示原始文本）"));
  }
  function setSpeakerColors(enabled: boolean) {
    setColorsOn(enabled); try { localStorage.setItem("lsp-colors", enabled ? "on" : "off"); } catch { /* ignore */ }
    persistPref({ colors: enabled });
    showToast(enabled ? __t("按角色着色已开启") : __t("按角色着色已关闭"));
  }
  async function toggleScriptSuggestions(enabled: boolean) {
    const myScript = scriptIdRef.current; if (!myScript) return;
    try {
      await api.updateScript(myScript, { suggestionsEnabled: enabled });
      if (scriptIdRef.current !== myScript) return;
      await loadSnapshot(myScript);
      if (scriptIdRef.current !== myScript) return;
      showToast(enabled ? __t("已开启本剧本的行动建议") : __t("已关闭本剧本的行动建议"));
    } catch (e) { showToast(__t("切换行动建议失败：") + (e as Error).message); }
  }
  async function requestSuggestions(turnId: string, sceneIdArg: string) {
    const myScript = scriptIdRef.current; if (!myScript) return;
    const myBranch = branchRef.current;
    const seq = suggestionSeq.current + 1; suggestionSeq.current = seq;
    try { suggestionAbortRef.current?.abort(); } catch { /* ignore */ }
    const ctrl = new AbortController(); suggestionAbortRef.current = ctrl;
    setSuggestionLoading(true); setSuggestionOptions(null);
    try {
      const r = await api.suggestions(myScript, { sceneId: sceneIdArg, turnId }, { branchId: myBranch || undefined, signal: ctrl.signal });
      if (suggestionSeq.current !== seq || scriptIdRef.current !== myScript || branchRef.current !== myBranch) return;
      setSuggestionOptions({ turnId, options: r.options || [] });
    } catch (e) { if (suggestionSeq.current === seq && !isAbortError(e)) setSuggestionOptions(null); /* 行动建议失败不影响正回合：静默不显示 */ }
    finally { if (suggestionSeq.current === seq) { suggestionAbortRef.current = null; setSuggestionLoading(false); } }
  }
  function fillSuggestion(opt: SuggestionOption) {
    if (!playerId) return;
    setComposerMode("act"); setSpeaker(playerId); setMultiInputOpen(false); setInput(opt.text);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }
  function sendSuggestion(opt: SuggestionOption) {
    if (!playerId || busy || sceneDone) return;
    setComposerMode("act"); setSpeaker(playerId); setMultiInputOpen(false); setInput(opt.text);
    void submitTurn({ text: opt.text, speaker: playerId });
  }
  function stopAmbientPlayback() {
    const h = ambientRef.current; ambientRef.current = null; if (h) { try { h.stop(); } catch { /* ignore */ } }
  }
  function toggleAmbient() {
    if (ambientOn) { stopAmbientPlayback(); ambientSceneKeyRef.current = ""; setAmbientOn(false); showToast(__t("环境音已静音")); return; }
    if (!scene || !stageAmbient) { showToast(__t("本场未设置环境音（在「编辑剧本资料 → 场」的「环境音」里选择）")); return; }
    const key = scene.id + "|" + (scene.ambient || "");
    stopAmbientPlayback();
    const h = startAmbient(stageAmbient);
    if (!h) { showToast(__t("当前浏览器不支持环境音播放")); return; }
    ambientRef.current = h; ambientSceneKeyRef.current = key; setAmbientOn(true); showToast(__t("环境音已开启：") + __t(ambientLabel(stageAmbient)));
  }
  function toggleComposerMode() {
    if (!myCharacter) { showToast(__t("先在「编辑剧本资料 → 剧本信息」设置「我的角色」，才能记录心声")); return; }
    setComposerMode(m => m === "monologue" ? "act" : "monologue");
    if (inputRef.current) inputRef.current.focus();
  }
  async function submitMonologue() {
    if (!scriptId || !scene || busy) return;
    const text = input.trim();
    if (!text) { showToast(__t("先写下你的心声")); if (inputRef.current) inputRef.current.focus(); return; }
    if (!myCharacter) { showToast(__t("先在「编辑剧本资料 → 剧本信息」设置「我的角色」，才能记录心声")); return; }
    const myScript = scriptIdRef.current, myBranch = branchRef.current, myScene = sceneIdRef.current || scene.id;
    const token = ++turnSeqRef.current;
    setBusy(true); setBusyMessage(__t("记录心声中…")); setError("");
    try {
      const r = await api.addMonologue(myScript, { sceneId: myScene, text }, { branchId: myBranch || undefined });
      if (token !== turnSeqRef.current || scriptIdRef.current !== myScript || branchRef.current !== myBranch) return;
      setInput(""); setMonologues(prev => [...prev, r.monologue]);
      showToast(__t("已记下你的心声（仅你可见）"));
    } catch (e) {
      if (token !== turnSeqRef.current || isAbortError(e)) return;
      setError(__t("记录心声失败：") + (e as Error).message); showToast(__t("记录心声失败"));
    }
    finally { if (token === turnSeqRef.current) { setBusy(false); setBusyMessage(""); } }
  }
  function submitInput() {
    if (composerIsMonologue) { void submitMonologue(); return; }
    if (multiInputOpen) {
      const parts = draftInputParts();
      if (!parts.length) {
        showToast(__t("先写一段内容再发送"));
        const first = inputParts[0];
        const el = first ? document.getElementById("part-text-" + first.id) as HTMLTextAreaElement | null : null;
        el?.focus();
        return;
      }
      void submitTurn({ parts });
      return;
    }
    void submitTurn();
  }
  async function deleteMonologue(id: string) {
    const myScript = scriptIdRef.current; if (!myScript) return;
    const myBranch = branchRef.current;
    try {
      await api.deleteMonologue(myScript, id, { branchId: myBranch || undefined });
      if (scriptIdRef.current !== myScript || branchRef.current !== myBranch) return;
      setMonologues(prev => prev.filter(m => m.id !== id)); showToast(__t("已删除这条心声"));
    }
    catch (e) { if (isAbortError(e) || scriptIdRef.current !== myScript) return; showToast(__t("删除心声失败：") + (e as Error).message); }
  }
  async function submitTurn(opts?: { text?: string; speaker?: string; opening?: boolean; parts?: TurnInputPart[] }) {
    if (!scriptId || !scene || busy) return;
    const isOpening = opts?.opening === true;
    const parts = !isOpening && opts?.parts && opts.parts.length ? opts.parts.map(p => ({ kind: p.kind, ...(p.kind === "character" ? { characterId: p.characterId || "" } : {}), text: p.text.trim() })).filter(p => p.text.length > 0) : undefined;
    const hasParts = !!parts && parts.length > 0;
    if (!isOpening && opts?.parts && !hasParts) { showToast(__t("先写一段内容再发送")); return; }
    const text = isOpening ? "" : (opts && opts.text !== undefined ? opts.text : input).trim();
    const speakWith = isOpening ? "director" : (opts && opts.speaker ? opts.speaker : speaker);
    if (!isOpening && !hasParts && !text) { showToast(__t("先写一句导演指令或角色行动")); if (inputRef.current) inputRef.current.focus(); return; }
    if (!isOpening) {
      if (opts && opts.text !== undefined) setInput(opts.text);
      if (opts && opts.speaker) setSpeaker(opts.speaker);
    }
    const myScript = scriptIdRef.current, myBranch = branchRef.current, myScene = sceneIdRef.current || scene.id;
    const seq = ++turnSeqRef.current;
    try { turnAbortRef.current?.abort(); } catch { /* ignore */ }
    const ctrl = new AbortController(); turnAbortRef.current = ctrl;
    resetSuggestions();
    setBusy(true); setBusyMessage(__t("主演出流式生成中…")); setError(""); setStagePreview("");
    const stillCurrent = () => turnSeqRef.current === seq && scriptIdRef.current === myScript && branchRef.current === myBranch && sceneIdRef.current === myScene;
    try {
      const viewArg: "player" | "director" = isPlayerView ? "player" : "director";
      const reqBody = isOpening
        ? { sceneId: myScene, opening: true, view: viewArg }
        : hasParts
          ? { sceneId: myScene, parts, view: viewArg }
          : { sceneId: myScene, speaker: speakWith, input: text, view: viewArg };
      const res = await api.postTurnStream(myScript, reqBody,
        (msg) => { if (turnSeqRef.current === seq) setBusyMessage(msg); },
        (preview) => { if (turnSeqRef.current === seq) setStagePreview(preview); },
        { branchId: myBranch || undefined, signal: ctrl.signal });
      // 旧请求不覆盖新视图、不清新输入、不弹旧 toast：提交返回后必须仍是发起时的剧本 / 分支 / 场景。
      if (!stillCurrent()) return;
      if (!isOpening) {
        if (hasParts) setInputParts(prev => prev.map(p => ({ ...p, text: "" })));
        else setInput("");
      }
      setStagePreview("");
      await loadSnapshot(myScript);
      if (!stillCurrent()) return;
      if (res.status === "ok") {
        const n = visibleDiffRows(res.diff || [], isPlayerView, playerId).length;
        showToast(isOpening ? __t("AI 开场已生成 · 可点「编辑正文」修改或生成备选") : n ? __t("本轮完成 · 状态变化 ") + n + __t(" 项") : __t("本轮完成"));
        handleTurnDiff(res.turn.id, n);
        if (scriptSuggestionsEnabled && suggestionsOn && myCharacter && playerInCast && !sceneDone) { void requestSuggestions(res.turn.id, myScene); }
      } else {
        const msg = res.errors && res.errors.length ? res.errors.map(e => e.message).join("；") : res.status;
        setError(__t("本轮未通过校验：") + msg); showToast(__t("本轮未通过校验"));
      }
    } catch (e) {
      if (!stillCurrent() || isAbortError(e)) return;
      setError(__t("请求失败：") + (e as Error).message); showToast(__t("请求失败"));
    }
    finally { if (turnSeqRef.current === seq) { turnAbortRef.current = null; setBusy(false); setBusyMessage(""); setStagePreview(""); } }
  }
  function onTabKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>, tab: "roles" | "lore" | "threads" | "inner") {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const order: ("roles" | "lore" | "threads" | "inner")[] = isPlayerView && myCharacter ? ["roles", "lore", "threads", "inner"] : ["roles", "lore", "threads"];
    const idx = order.indexOf(tab);
    const next = e.key === "ArrowRight" ? order[(idx + 1) % order.length]! : e.key === "ArrowLeft" ? order[(idx - 1 + order.length) % order.length]! : e.key === "Home" ? order[0]! : order[order.length - 1]!;
    setRailTab(next);
    const el = document.getElementById("tab-" + next); if (el) el.focus();
  }

  const diffTurnId = drawer?.kind === "diff" ? drawer.turnId : undefined;
  const diffTurnObj = diffTurnId ? (snap?.turns || []).find(t => t.id === diffTurnId) || null : null;
  const diffAll: StateDiff[] = diffTurnObj?.stateResult?.diff || [];
  const diffRows = prioritizeDiffRows(visibleDiffRows(diffAll, isPlayerView, playerId), playerId);
  const diffItems = diffRows.map(r => r.item);
  const diffSeq = diffAll.length ? diffAll[0]!.seq : (diffTurnObj?.stateResult?.eventSeq ?? 0);
  const diffStatus = diffTurnObj?.stateResult?.status || "";
  const allUndone = diffAll.length > 0 && diffAll.every((_, i) => undoneOps[diffSeq + ":" + i] || IRREVERSIBLE_KINDS.has(diffAll[i]!.kind));
  async function undoOp(seq: number, index: number) {
    const myScript = scriptIdRef.current, myBranch = branchRef.current;
    try {
      await api.revertOp(myScript, seq, index, { branchId: myBranch || undefined });
      if (scriptIdRef.current !== myScript || branchRef.current !== myBranch) return;
      setUndoneOps(prev => ({ ...prev, [seq + ":" + index]: true }));
      await loadSnapshot(myScript);
      if (scriptIdRef.current === myScript && branchRef.current === myBranch) showToast(__t("已撤销：写入 system 事件，可再回退"));
    }
    catch (e) { if (isAbortError(e) || scriptIdRef.current !== myScript) return; showToast(__t("撤销失败：") + (e as Error).message); }
  }
  async function undoAll() {
    if (!diffAll.length) return;
    const myScript = scriptIdRef.current, myBranch = branchRef.current, mySeq = diffSeq;
    let okCount = 0; let failCount = 0;
    for (let i = diffAll.length - 1; i >= 0; i--) {
      const key = mySeq + ":" + i;
      if (undoneOps[key]) continue; // 已撤销项跳过，避免重复追加逆操作事件/覆盖新值
      if (IRREVERSIBLE_KINDS.has(diffAll[i]!.kind)) { failCount++; continue; }
      try {
        await api.revertOp(myScript, mySeq, i, { branchId: myBranch || undefined });
        if (scriptIdRef.current !== myScript || branchRef.current !== myBranch) return;
        setUndoneOps(prev => ({ ...prev, [key]: true }));
        okCount++;
      } catch (e) { if (isAbortError(e)) return; failCount++; }
    }
    if (scriptIdRef.current !== myScript || branchRef.current !== myBranch) return;
    await loadSnapshot(myScript).catch(() => null);
    if (scriptIdRef.current !== myScript || branchRef.current !== myBranch) return;
    if (okCount === 0 && failCount > 0) showToast(__t("没有可撤销的操作（{0} 项不可逆或失败）", [failCount]));
    else if (failCount > 0) showToast(__t("已撤销 {0} 项，{1} 项未能撤销", [okCount, failCount]));
    else showToast(__t("已全部撤销"));
  }

  async function rollbackLatest() {
    const turn = latestTurn;
    if (!turn || (turn.stateResult?.status || "ok") !== "ok") { showToast(__t("没有可回退的回合")); return; }
    const items = turn.stateResult?.diff || [];
    const seq = items.length ? items[0]!.seq : (turn.stateResult?.eventSeq || 0);
    if (!seq) { showToast(__t("上一回合没有可回退的状态事件")); return; }
    const myScript = scriptIdRef.current, myBranch = branchRef.current;
    let undone = 0;
    for (let i = items.length - 1; i >= 0; i--) {
      const key = seq + ":" + i; if (undoneOps[key]) continue;
      if (IRREVERSIBLE_KINDS.has(items[i]!.kind)) continue; // 不可逆操作如引入人物 / 新增地点跳过
      try {
        await api.revertOp(myScript, seq, i, { branchId: myBranch || undefined });
        if (scriptIdRef.current !== myScript || branchRef.current !== myBranch) return;
        setUndoneOps(prev => ({ ...prev, [key]: true })); undone++;
      } catch (e) { if (isAbortError(e)) return; /* 冲突 / 不可撤销跳过 */ }
    }
    if (scriptIdRef.current !== myScript || branchRef.current !== myBranch) return;
    await loadSnapshot(myScript).catch(() => null);
    if (scriptIdRef.current !== myScript || branchRef.current !== myBranch) return;
    showToast(undone ? __t("已回退上一回合的状态变化（") + undone + __t(" 项；历史保留）") : __t("上一回合没有可回退的操作"));
  }

  const inspectorTurn = drawer?.kind === "inspector" ? (drawer.turnId ? (snap?.turns || []).find(t => t.id === drawer.turnId) || latestTurn : latestTurn) : null;
  const inspManifest: any = inspectorTurn?.manifest || null;
  const inspBudget: any = inspManifest?.budget || budget;
  const inspSections: { key: string; tokens: number }[] = inspManifest?.sections || [];
  const tokenOf = (key: string) => inspSections.find(s => s.key === key)?.tokens || 0;
  const inspRows: { key: string; label: string; cap: number; req: string; required?: boolean }[] = [
    { key: "rules", label: __t("规则 · 文风"), cap: inspBudget.rules || 400, req: __t("必带 1"), required: true },
    { key: "scene", label: __t("场次卡"), cap: inspBudget.scene || 300, req: __t("必带 2"), required: true },
    { key: "states", label: __t("在场角色"), cap: inspBudget.states || 720, req: __t("必带 3"), required: true },
    { key: "threads", label: __t("未结线索"), cap: inspBudget.threads || 200, req: __t("必带 4"), required: true },
    { key: "recent", label: __t("最近原文"), cap: inspBudget.recent || 1200, req: __t("次带 5") },
    { key: "summary", label: __t("本章摘要"), cap: inspBudget.summary || 300, req: __t("次带 6") },
    { key: "lore", label: __t("设定检索"), cap: inspBudget.lore || 500, req: __t("可砍 7") },
  ];
  const inspTotal = inspManifest?.totalTokens || 0;
  const inspTotalCap = inspBudget.total || 3500;
  const inspPct = Math.min(100, Math.round(inspTotal / inspTotalCap * 1000) / 10);
  const dropped: { what: string; reason: string; tokens?: number }[] = inspManifest?.dropped || [];

  function fmtSide(kind: string, v: unknown): string {
    if ((kind === "learnFact" || kind === "forgetFact") && Array.isArray(v)) return v.length ? v.map(id => factMap.get(String(id)) || String(id)).join("、") : __t("（无）");
    return formatValue(v);
  }
  function onScrimClick() {
    // 点击遮罩不再关闭对话框 / 抽屉，避免误触；请用关闭按钮或 Esc。
    if (drawer) return;
    if (mobileNav) { setMobileNav(false); return; }
    if (railOpen && narrow) setRailOpen(false);
  }

  const modeOf = (s: { mode?: "director" | "immersive" }) => s.mode === "immersive" ? "immersive" : "director";
  const homeShownScripts = scripts.filter(s => homeModeFilter === "all" || modeOf(s) === homeModeFilter);
  const settingsEl = dialog === "settings" ? (
    <SettingsModal onClose={() => setDialog(null)} showToast={showToast} postprocessOn={postprocessOn} colorsOn={colorsOn} onPostprocessChange={setPostprocess} onColorsChange={setSpeakerColors} lang={lang} onLangChange={changeLang} theme={theme} onThemeChange={changeTheme} suggestionsOn={suggestionsOn} onSuggestionsChange={setSuggestionsEnabled} onBudgetSaved={(n, plan) => { setConfiguredBudget(n); if (plan) setConfiguredBudgetPlan(plan); }} />
  ) : null;

  if (view === "workshop") {
    return (
      <ApiReactContext.Provider value={api}>
        <>
          <div style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }} dangerouslySetInnerHTML={{ __html: SPRITE }} />
          <Suspense fallback={<div className="ws-root"><div className="ws-main"><p className="ws-hint">{__t("加载幕间…")}</p></div></div>}>
            <Workshop
              onExit={goHome}
              onEnterScript={(id) => enterStage(id)}
              onCreateDemo={() => { setHomeTitle(""); void createScriptFromHome("demo"); }}
              onCreateBlank={() => { setHomeTitle(""); void createScriptFromHome("blank"); }}
              onSettings={() => setDialog("settings")}
            />
          </Suspense>
          {settingsEl}
        </>
      </ApiReactContext.Provider>
    );
  }
  if (view !== "stage") {
    const showingIntro = view === "intro" && !!introItem;
    const crumb = showingIntro && introItem ? __t("剧本库 / ") + introItem.title : __t("剧本库");
    return (
      <ApiReactContext.Provider value={api}>
      <>
        <div style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }} dangerouslySetInnerHTML={{ __html: SPRITE }} />
        <div className="home">
          <HomeHeader crumb={crumb} onHome={goHome} onSettings={() => setDialog("settings")} />
          {showingIntro && introItem ? (
            <main className="intro-main">
              <div className="intro-card">
                <div className="intro-kicker">{__t("剧本介绍 · SCRIPT INTRODUCTION")}</div>
                <h1 className="intro-title">{introItem.title}</h1>
                <div className="intro-meta">
                  <span className={"pill " + (modeOf(introItem) === "immersive" ? "gold" : "plain")}>{modeOf(introItem) === "immersive" ? __t("沉浸剧本") : __t("导演剧本")}</span>
                  {introItem.source === "workshop" ? <span className="pill gold">{__t("AI 工坊")}</span> : null}
                  {(introItem.tags || []).map(tag => <span className="pill plain" key={tag}>{tag}</span>)}<span className="pill plain">{__t("{0}章", [introItem.chapterCount])}</span><span className="pill plain">{__t("{0}场", [introItem.sceneCount])}</span><span className="pill plain">{__t("{0}位人物", [introItem.characterCount ?? 0])}</span>
                  {introItem.premise ? <span className="pill gold">{introItem.premise}</span> : null}
                </div>
                <div className="intro-actions">
                  <button className="btn primary" type="button" onClick={() => enterStage(introItem.id)}><Icon name="flag" sm />{__t("进入剧本")}</button>
                  <button className="btn ghost" type="button" onClick={goHome}>{__t("← 返回剧本库")}</button>
                  <button className="btn danger intro-delete" type="button" onClick={() => { setDeleteError(""); setDeleteTarget(introItem); }}>{__t("删除剧本")}</button>
                </div>
                <div className="md-body" dangerouslySetInnerHTML={{ __html: renderMarkdown(introItem.intro && introItem.intro.trim() ? introItem.intro : "## " + introItem.title + "\n\n" + (introItem.premise || __t("（这本剧本还没有写介绍。）")) + __t("\n\n> 进入剧本后，在「编辑剧本资料 → 剧本信息」里可以编辑剧本介绍，或载入一个本机 Markdown 文件。")) }} />
                <p className="intro-hint">{__t("提示：也可以回到剧本库，双击这张卡片直接进入演出。")}</p>
              </div>
            </main>
          ) : (
            <main className="home-main">
              <div className="home-hero">
                <div>
                  <div className="home-kicker">{__t("LIBRARY · 剧本库")}</div>
                  <h1 className="home-title">{__t("你的剧本")}</h1>
                  <p className="home-sub">{__t("单击剧本查看介绍，双击直接进入演出。每一本剧本都包含自己的章、场、人物表、地点、设定、线索与事实。")}</p>
                </div>
                <div className="home-actions">
                  <a className="btn ghost" href="/flow.html" target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }} title={__t("查看项目运行流程图")}><Icon name="book" sm />{__t("运行流程")}</a>
                  <label className="btn ghost" style={{ cursor: "pointer", position: "relative", display: "inline-flex", alignItems: "center" }} title={__t("导入 .lspkg 私有剧本包")}>
                    <input type="file" accept=".lspkg,application/zip" aria-label={__t("导入剧本包")} disabled={homeImporting} style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e) => { const inp = e.currentTarget; void importScriptFromHome(inp.files && inp.files[0] ? inp.files[0] : null, inp); }} />
                    <Icon name="upload" sm />{homeImporting ? __t("导入中…") : __t("导入剧本包")}
                  </label>
                  <button className="btn primary" type="button" onClick={() => setHomeCreating(v => !v)}>{__t("＋ 新建剧本")}</button>
                </div>
              </div>
              <div className="home-filter" role="group" aria-label={__t("按剧本类型筛选")}>
                {([["all", __t("全部")], ["director", __t("导演剧本")], ["immersive", __t("沉浸剧本")]] as const).map(([v, label]) => (
                  <button key={v} type="button" className={"btn sm " + (homeModeFilter === v ? "primary" : "ghost")} aria-pressed={homeModeFilter === v} onClick={() => setHomeModeFilter(v)}>{label}</button>
                ))}
                <span className="home-filter-count">{__t("共 {0}本 · 当前显示 {1}本", [scripts.length, homeShownScripts.length])}</span>
              </div>
              {homeCreating ? (
                <div className="home-create">
                  <input value={homeTitle} onChange={(e) => setHomeTitle(e.target.value)} placeholder={__t("新剧本标题（可留空）")} aria-label={__t("新剧本标题")} onKeyDown={(e) => { if (e.key === "Enter") void createScriptFromHome("blank"); }} />
                  <button className="btn sm primary" type="button" onClick={() => void createScriptFromHome("blank")}>{__t("新建空白剧本")}</button>
                  <button className="btn sm" type="button" onClick={() => void createScriptFromHome("demo")}>{__t("新建演示剧本")}</button>
                  <button className="btn sm" type="button" onClick={() => { setHomeCreating(false); setHomeTitle(""); setView("workshop"); }}>{__t("AI 剧本工坊")}</button>
                  <button className="btn sm ghost" type="button" onClick={() => { setHomeCreating(false); setHomeTitle(""); }}>{__t("取消")}</button>
                </div>
              ) : null}
              {homeError ? <div className="error-banner" role="alert" style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}><span>{homeError}</span><button className="btn sm" type="button" onClick={() => void reloadScripts()}>{__t("重试")}</button></div> : null}
              {(!scriptsLoaded || homeLoading) && !homeError ? (
                <div className="boot" role="status" style={{ minHeight: "160px" }}><span className="spinner" aria-hidden="true"></span>{__t("加载剧本列表…")}</div>
              ) : scripts.length === 0 ? (
                homeError ? null : <div className="home-empty"><div className="home-empty-title">{__t("还没有剧本")}</div><p>{__t("点击右上角「＋ 新建剧本」，创建一本空白剧本开始搭建世界；也可以先建一本演示剧本看看示例，或导入 .lspkg 私有剧本包。")}</p></div>
              ) : homeShownScripts.length === 0 ? (
                <div className="home-empty"><div className="home-empty-title">{__t("没有该类型的剧本")}</div><p>{__t("当前筛选为「{0}」；可在剧本资料的「剧本信息」里切换类型，或切回「全部」。", [homeModeFilter === "immersive" ? __t("沉浸剧本") : __t("导演剧本")])}</p></div>
              ) : (
                <div className="script-grid">
                  {homeShownScripts.map((s, idx) => (
                    <div className="script-card-wrap" key={s.id}>
                      <button className={"script-card cover-" + (idx % 5)} type="button" onClick={() => onCardClick(s)} onDoubleClick={() => onCardDoubleClick(s)} aria-label={__t("剧本「") + s.title + __t("」：单击查看介绍，双击直接进入")} title={__t("单击查看介绍 · 双击直接进入")}>
                        <div className={"script-cover" + (safeImageSrc(s.cover) ? " has-image" : "")}>{safeImageSrc(s.cover) ? <img className="cover-bg" src={safeImageSrc(s.cover)} alt="" aria-hidden="true" onError={(e) => { e.currentTarget.style.display = "none"; }} /> : null}<span className="cover-mark">{__t("剧本 · SCRIPT")}</span><span className="cover-title">{s.title}</span></div>
                        <div className="script-body">
                          <div className="script-premise">{s.premise || __t("（还没有简介）")}</div>
                          <div className="script-meta-row"><span className={"pill " + (modeOf(s) === "immersive" ? "gold" : "plain")}>{modeOf(s) === "immersive" ? __t("沉浸剧本") : __t("导演剧本")}</span>{s.source === "workshop" ? <span className="pill gold">{__t("AI 工坊")}</span> : null}{(s.tags || []).slice(0, 3).map(tag => <span className="pill plain" key={tag}>{tag}</span>)}<span className="pill plain">{__t("{0}章", [s.chapterCount])}</span><span className="pill plain">{__t("{0}场", [s.sceneCount])}</span><span className="pill plain">{__t("{0}位人物", [s.characterCount ?? 0])}</span></div>
                          <div className="script-enter-hint"><span>{__t("单击查看介绍")}</span><span>{__t("双击直接进入 →")}</span></div>
                        </div>
                      </button>
                      <button className="script-delete" type="button" aria-label={__t("删除剧本：{0}", [s.title])} title={__t("删除剧本")} onClick={(e) => { e.stopPropagation(); setDeleteError(""); setDeleteTarget(s); }}>{__t("删除")}</button>
                    </div>
                  ))}
                </div>
              )}
              <p className="home-foot">{__t("封面与介绍可在剧本内「编辑剧本资料 → 剧本信息」设置：封面可用本机图片或 .lspkg 剧本包里的图片，都没有时显示渐变色块；介绍可直接编辑或载入 Markdown 文件。剧本包以 .lspkg 导出 / 导入，冒险书可导出 Markdown / HTML。")}</p>
            </main>
          )}
        </div>
        {settingsEl}
        {deleteTarget ? (
          <div className="ws-overlay" role="dialog" aria-modal="true" aria-label={__t("删除剧本确认")}>
            <div className="ws-modal">
              <h2>{__t("删除剧本《{0}》？", [deleteTarget.title])}</h2>
              <p className="ws-hint">{__t("将永久删除该剧本的全部内容：章、场、人物、地点、设定、线索、事实、分支、回合、事件、摘要与工坊来源信息；此操作不可撤销。")}</p>
              {deleteError ? <div className="ws-alert error" role="alert">{deleteError}</div> : null}
              <div className="ws-actions">
                <button className="btn ghost" type="button" disabled={deletingScript} onClick={() => { if (!deletingScript) { setDeleteTarget(null); setDeleteError(""); } }}>{__t("取消")}</button>
                <button className="btn danger-solid" type="button" disabled={deletingScript} onClick={() => void confirmDeleteScript()}>{deletingScript ? __t("删除中…") : __t("确认删除")}</button>
              </div>
            </div>
          </div>
        ) : null}
        <Toast message={toast} />
      </>
      </ApiReactContext.Provider>
    );
  }

  if (!snap) {
    return <div className="boot">{error ? <span role="alert">{error}</span> : <><span className="spinner" aria-hidden="true"></span>{__t("加载幕间…")}</>}</div>;
  }

  return (
    <ApiReactContext.Provider value={api}>
    <>
      <div style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }} dangerouslySetInnerHTML={{ __html: SPRITE }} />
      <div className="app" id="appRoot">
        <header className="topbar">
          <button className="iconbtn mobile-only" id="menuBtn" type="button" aria-label={__t("打开章场导航")} aria-controls="sidebar" aria-expanded={mobileNav} onClick={() => { setMobileNav(v => !v); if (narrow) setRailOpen(false); }}><Icon name="menu" /></button>
          <a className="brand" href="#" onClick={(e) => { e.preventDefault(); goHome(); }} title={__t("返回剧本库")}>
            <span className="brand-mark" aria-hidden="true"><BrandMark /></span>
            <span className="brand-text"><span className="brand-name">{__t("幕间")}</span><span className="brand-sub">Living Stage</span></span>
          </a>
          <nav className="crumb" aria-label={__t("当前位置")}>
            <strong>{snap.script.title}</strong><span className="sep">/</span>
            <span className="crumb-extra">{chapter?.title || ""}</span><span className="sep crumb-extra">/</span>
            <span>{scene?.title || ""}</span>
          </nav>
          <span className="topbar-spacer"></span>
          <div className="topbar-actions">
            <button className={"view-toggle state-toggle" + (isPlayerView ? " player-view" : "")} type="button" aria-pressed={isPlayerView} aria-label={__t("当前：") + (isPlayerView ? __t("我的视角 · ") + (myCharacter?.name || __t("我的角色")) : __t("导演视角")) + __t("；点击切换视角")} title={__t("我的视角按「我的角色」可知范围呈现；导演视角看全局")} onClick={toggleViewMode}><Icon name="eye" sm /><span className="state-label">{isPlayerView ? __t("我的视角 · ") + (myCharacter?.name || __t("我")) : __t("导演视角")}</span></button>
            <button className="state-toggle restart-btn" type="button" onClick={() => { setRestartError(""); setRestartOpen(true); }} aria-label={__t("重新开始")} title={__t("清空上下文并重置所有状态")} disabled={restarting}><Icon name="refresh" sm /><span className="state-label">{__t("重新开始")}</span></button>
            <button className="budget-chip" type="button" onClick={() => setDrawer({ kind: "inspector" })} aria-label={__t("打开上下文检查器，已用 ") + usedTokens + __t("，上限 ") + (budget.total || 3500) + " token"}>
              <Icon name="layers" sm />
              <span className="budget-full">{__t("上下文")}<b>{usedTokens}</b> / {budget.total || 3500}</span>
              <span className="budget-short"><b>{usedTokens}</b> / {budget.total || 3500}</span>
              <span className="bar" aria-hidden="true"><i style={{ width: Math.min(100, Math.round(usedTokens / (budget.total || 3500) * 100)) + "%" }}></i></span>
            </button>
            <button className="state-toggle" id="stateBtn" type="button" aria-label={railOpen ? __t("收起状态面板") : __t("打开状态面板")} aria-controls="rail" aria-expanded={railOpen} onClick={() => setRailOpen(v => !v)}>
              <Icon name="users" sm /><span className="state-label">{__t("状态")}</span>
            </button>
            <button className="iconbtn" type="button" aria-label={__t("事件日志")} onClick={() => setDrawer({ kind: "events" })}><Icon name="history" /></button>
<a className="iconbtn" href="https://github.com/xia-sc/living-stage" target="_blank" rel="noopener noreferrer" aria-label={__t("GitHub 仓库")} title={__t("GitHub 仓库")}><Icon name="github" /></a>
            <button className="iconbtn" type="button" aria-label={__t("设置")} title={__t("设置")} onClick={() => setDialog("settings")}><Icon name="sliders" /></button>
          </div>
        </header>

        <div className="workarea" ref={workareaRef} style={{ "--rail-width": railWidthApplied + "px" } as CSSProperties}>
          <aside className="sidebar" id="sidebar" aria-label={__t("剧本的章与场")} inert={compactNav && !mobileNav}>
            <div className="side-block">
              <div className="work-card">
                <span className="work-glyph" aria-hidden="true"><Icon name="book" /></span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="work-title">{snap.script.title}</div>
                  <div className="work-sub">{__t("剧本 · {0}章 · {1}场", [chapters.length, scenes.length])}</div>
                </div>
                <button className="iconbtn" type="button" style={{ width: 30, height: 30 }} aria-label={__t("返回剧本库")} onClick={goHome}><Icon name="chev" sm /></button>
              </div>
            </div>
            <div className="side-block">
              <div className="side-label"><span>{__t("剧本 · 章与场")}</span><span>{__t("{0}场", [scenes.length])}</span></div>
              {chapters.map((ch, ci) => {
                const chScenes = scenes.filter(s => s.chapterId === ch.id).sort((a, b) => a.order - b.order);
                const collapsed = !!collapsedChapters[ch.id];
                return (
                  <div className={"chapter" + (collapsed ? " collapsed" : "")} key={ch.id}>
                    <button className="chapter-head" type="button" aria-expanded={!collapsed} aria-controls={"scenes-" + ch.id} onClick={() => setCollapsedChapters(prev => ({ ...prev, [ch.id]: !prev[ch.id] }))}>
                      <span className="chap-num">{String(ci + 1).padStart(2, "0")}</span><span>{ch.title}</span><Icon name="chev" sm className="chev" />
                    </button>
                    {ch.synopsis ? <div className="chapter-meta">{ch.synopsis}</div> : null}
                    <div className="scene-list" id={"scenes-" + ch.id}>
                      {chScenes.map((s, i) => (
                        <button key={s.id} className="scene-item" type="button" aria-current={scene?.id === s.id ? "true" : undefined} onClick={() => { autoRunNearBottomRef.current = true; pendingStageScrollRef.current = true; setSceneNow(s.id); resetWrapHint(); setMobileNav(false); setDrawer(null); setUnseenDiffTurnId(""); }}>
                          <span className="scene-idx">{(["i", "ii", "iii", "iv", "v", "vi"][i] || String(i + 1))}</span><span>{s.title}</span>
                          <span className="scene-state">{scene?.id === s.id ? <><span className="dot warn"></span> {__t("进行中")}</> : (s.state === "done" ? __t("已结束") : __t("未开场"))}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="side-block">
              <div className="side-label"><span>{__t("资料")}</span></div>
              <div className="side-nav">
                <button type="button" title={__t("在右侧面板打开角色库")} onClick={() => openRail("roles")}><Icon name="users" sm />{__t("角色库")}<span className="count">{characters.length}</span></button>
                <button type="button" title={__t("在右侧面板打开设定库")} onClick={() => openRail("lore")}><Icon name="book" sm />{__t("设定库")}<span className="count">{lore.length}</span></button>
                <button type="button" title={__t("在右侧面板打开线索与事实")} onClick={() => openRail("threads")}><Icon name="layers" sm />{__t("线索与事实")}<span className="count">{threads.length + factsForView.length}</span></button>
                <button type="button" onClick={() => setDialog("import")}><Icon name="upload" sm />{__t("导入角色卡…")}</button>
              </div>
            </div>
            <div className="sidebar-foot">
              <div className="side-nav">
                <button type="button" onClick={() => setShowEditor(true)}><Icon name="edit" sm />{__t("编辑剧本资料")}</button>
                <button type="button" onClick={() => { void api.downloadScriptPackage(scriptId, snap.script.title, (() => { try { return getCachedPreferences()?.packagePersona ?? (localStorage.getItem("lsp-package-persona") === "on"); } catch { return false; } })()).then(() => showToast(__t("剧本包 (.lspkg) 已开始下载"))).catch((e: Error) => { if (!isAbortError(e)) showToast(__t("导出失败：") + e.message); }); }}><Icon name="upload" sm />{__t("导出剧本包 .lspkg")}</button>
                <button type="button" onClick={() => { void api.downloadAdventure(scriptId, snap.script.title, "md").then(() => showToast(__t("冒险书 Markdown 已开始下载"))).catch((e: Error) => { if (!isAbortError(e)) showToast(__t("导出冒险书失败：") + e.message); }); }}><Icon name="book" sm />{__t("冒险书 Markdown")}</button>
                <button type="button" onClick={() => { void api.downloadAdventure(scriptId, snap.script.title, "html").then(() => showToast(__t("冒险书 HTML 已开始下载"))).catch((e: Error) => { if (!isAbortError(e)) showToast(__t("导出冒险书失败：") + e.message); }); }}><Icon name="book" sm />{__t("冒险书 HTML")}</button>
              </div>
              <div className="sidebar-note">{__t("数据存本机 SQLite；模型密钥只存本机。剧本包 .lspkg · 冒险书 Markdown / HTML。")}</div>
            </div>
          </aside>

          <section className="stage-col" aria-label={__t("舞台")}>
            <div className="stage-scroll" id="stageScroll" onScroll={(e) => { const el = e.currentTarget; autoRunNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160; }}>
              <div className="stage-inner">
                {sceneTransition > 0 && scene ? (
                  <div key={sceneTransition} className={"scene-transition" + ((chapterBgImage || sceneBgImage) ? " has-bg" : "")} aria-hidden="true" style={(chapterBgImage || sceneBgImage) ? ({ "--scene-bg": (chapterBgImage || sceneBgImage) } as CSSProperties) : undefined}>
                    <span className="scene-transition-kicker">{chapter?.title || ""}</span>
                    <strong className="scene-transition-title">{scene.title}</strong>
                    <span className="scene-transition-meta">{[locationMap.get(scene.locationId), scene.time].filter(Boolean).join(" · ")}</span>
                  </div>
                ) : null}
                <header className={"stage-head" + (sceneBgImage ? " has-bg" : "")} style={sceneBgImage ? ({ "--stage-bg": sceneBgImage } as CSSProperties) : undefined}>
                  <div className="stage-kicker"><span>{chapter?.title || ""}</span><span aria-hidden="true">·</span><span className="k-gold">{__t("第 {0}场", [sceneOrdinal])}</span><span className="pill gold"><span className="dot gold"></span>{scene?.state === "done" ? __t("已结束") : __t("进行中")}</span></div>
                  <div className="stage-title-row">
                    <h1 className="stage-title">{scene?.title || __t("未选择场次")}</h1>
                    <div className="stage-actions">
                      <button className="btn sm ghost" type="button" onClick={() => setDialog("branches")} aria-label={__t("分支与回放")}><Icon name="branch" sm />{__t("分支")}</button>
                      <button className="btn sm ghost" type="button" onClick={() => void rollbackLatest()}><Icon name="undo" sm />{__t("回退")}</button>
                      <button className="btn sm ghost wrap-hint-btn" type="button" disabled={sceneDone || !scene || wrapHintLoading} onClick={() => void requestWrapHint()} title={__t("让 AI 依据本场进度建议是否适合收尾；只建议，不会自动结束本场")}><Icon name="clock" sm />{wrapHintLoading ? __t("评估中…") : __t("收尾建议")}</button>
                      <button className="btn sm" type="button" disabled={sceneDone || !scene} onClick={() => { if (sceneDone) showToast(__t("本场已结束")); else if (scene) setEndSceneOpen(true); }}><Icon name="flag" sm />{sceneDone ? __t("本场已结束") : __t("结束本场")}</button>
                      <button className={"btn sm ghost ambient-toggle" + (ambientActive ? " on" : "")} type="button" aria-pressed={ambientActive} aria-label={ambientActive ? __t("环境音已开启，点击一键静音") : stageAmbient ? __t("环境音已关闭，点击开启") : __t("本场未设置环境音")} disabled={!stageAmbient} title={stageAmbient ? __t("内置合成环境音（") + __t(ambientLabel(stageAmbient)) + __t("，无外链，默认关闭）") : __t("本场未设置环境音（在编辑剧本资料 → 场 里选择）")} onClick={toggleAmbient}><span aria-hidden="true">♪</span> {__t("环境音：{0}", [ambientActive ? __t("开") : __t("关")])}</button>
                    </div>
                  </div>
                  <div className="stage-meta">
                    <span className="meta-item"><Icon name="pin" sm />{scene ? (locationMap.get(scene.locationId) || __t("未知地点")) : "—"}</span>
                    <span className="meta-item"><Icon name="moon" sm />{scene?.time || "—"}</span>
                    <span className="meta-item">{__t("氛围 · {0}", [scene?.mood || "—"])}</span>
                    {branches.length > 1 ? <span className="meta-item" title={__t("当前分支（在「分支」里切换 / 新建）")}><Icon name="branch" sm />{__t("分支 · {0}", [currentBranchName])}</span> : null}
                    <span className="meta-item">{__t("视角 · 第三人称")}</span>
                  </div>
                  {scene?.goal ? <div className="stage-goal"><span className="label">{__t("本场目的")}</span><span>{scene.goal}</span></div> : null}
                  <div className="cast-row"><span className="label">{__t("在场")}</span>
                    {onstage.map(c => { const st = c.state; const statusKey = st?.aliveStatus || "alive"; const cls = ALIVE_CLASS[statusKey] || "ok"; return (
                      <span className={"cast-chip" + (c.tier === "lead" ? " lead" : "")} key={c.id}><span className="avatar" aria-hidden="true">{safeImageSrc(c.avatar) ? <img src={safeImageSrc(c.avatar)} alt="" /> : c.name.slice(0, 1)}</span>{c.name}<span className={"dot " + cls} title={__t(ALIVE_LABEL[statusKey] || statusKey)}></span></span>
                    ); })}
                    {onstage.length === 0 ? <span className="pill plain">{__t("本场未登记在场角色")}</span> : null}
                  </div>
                </header>
                {wrapHint && scene && wrapHint.scriptId === scriptId && wrapHint.branchId === branchId && wrapHint.sceneId === scene.id ? (
                  <section className={"wrap-hint" + (wrapHint.result.hint.ready ? " ready" : "")} aria-label={__t("本场可收尾建议")} role="status">
                    <div className="wrap-hint-head">
                      <strong>{wrapHint.result.hint.ready ? __t("可考虑收尾") : __t("还可以继续探索")}</strong>
                      <span className="pill plain">{wrapHint.result.cached ? __t("缓存 · 未再次评估") : __t("第 ") + wrapHint.result.count + "/" + wrapHint.result.maxHints + __t(" 次评估")}</span>
                      <button className="btn sm ghost" type="button" onClick={() => setWrapHint(null)}>{__t("收起")}</button>
                    </div>
                    <p className="wrap-hint-reason">{wrapHint.result.hint.reason}</p>
                    {wrapHint.result.hint.evidence ? <p className="wrap-hint-evidence">{__t("依据：{0}", [wrapHint.result.hint.evidence])}</p> : null}
                    {wrapHint.result.cooldown ? <p className="wrap-hint-note">{wrapHint.result.cooldown}{wrapHint.result.limitReached ? __t("（已达每场上限，未再次评估）") : ""}</p> : null}
                    {wrapHint.result.hint.ready ? <div className="wrap-hint-actions"><button className="btn sm" type="button" onClick={() => setEndSceneOpen(true)}><Icon name="flag" sm />{__t("结束本场…")}</button><span className="wrap-hint-note">{__t("将打开结束确认与人物去留选择；取消不会结束本场")}</span></div> : null}
                  </section>
                ) : null}
                {isPlayerView && myCharacter && chapter && chapter.recap ? (
                  <section className="chapter-recap" aria-label={__t("章末第一人称回顾")}>
                    <div className="chapter-recap-head"><span>{__t("章末回顾 · 你的视角")}</span><span>{chapter.title}</span></div>
                    <p className="chapter-recap-text">{chapter.recap}</p>
                  </section>
                ) : null}
                {error ? <div className="error-banner" role="alert">{error}</div> : null}
                <div className="feed" id="feed">
                  {sceneTurns.map(turn => {
                    const isOk = (turn.stateResult?.status || "ok") === "ok";
                    const status = turn.stateResult?.status || "ok";
                    const diffCount = visibleDiffRows(turn.stateResult?.diff || [], isPlayerView, playerId).length;
                    const parts = turn.inputParts && turn.inputParts.length ? turn.inputParts : null;
                    const label = parts ? __t("多段输入 · {0} 段", [parts.length]) : SPEAKER_LABEL(turn.speaker, characterMap, playerId);
                    const isReplaced = status === "replaced";
                    const collapsed = isReplaced && !expandedReplaced[turn.id];
                    const failureMessages = !isOk && !isReplaced ? Array.from(new Set([...(turn.stateResult?.errors || []).map(e => String(e.message || e.code || "").trim()).filter(Boolean), ...(turn.stateResult?.error ? [String(turn.stateResult.error).trim()] : [])].filter(Boolean))) : [];
                    let time = ""; try { time = new Date(turn.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }); } catch { /* ignore */ }
                    return (
                      <article className={"turn" + (isReplaced ? " replaced-turn" : "") + (collapsed ? " is-collapsed" : "")} data-turn={turn.index + 1} key={turn.id}>
                        <div className="turn-meta">
                          <span className="turn-num">Turn {String(turn.index + 1).padStart(2, "0")}</span>
                          <span>{label}</span><span className="turn-sep">/</span><span>{time}</span>
                          {(turn.manifest as Record<string, unknown> | undefined)?.opening === true ? <span className="pill gold" style={{ fontSize: "10px" }}>{(turn.manifest as Record<string, unknown>).authoredOpening === true ? __t("作者开场") : __t("AI 开场")}</span> : null}
                          {isOk && diffCount > 0 ? <button className={"turn-diff" + (unseenDiffTurnId === turn.id ? " unread" : "")} type="button" onClick={() => openDiffDrawer(turn.id)} aria-label={__t("查看本轮 ") + diffCount + __t(" 项状态变化")}><Icon name="layers" sm />{__t("状态变化 · {0}", [diffCount])}</button> : null}
                          {!isOk ? (status === "replaced" ? <span className="turn-diff plain" style={{ cursor: "default" }}>{__t("已重新生成（旧版本）")}</span> : <span className="turn-error"><Icon name="alert" sm />{status === "state-rejected" ? __t("状态校验未通过") : __t("演出失败")}</span>) : null}
                          {isReplaced ? <span className="pill plain replaced-note" style={{ fontSize: "10px" }}>{__t("不进入上下文")}</span> : null}
                          {isReplaced ? <button className="turn-diff plain replaced-toggle" type="button" aria-expanded={!collapsed} onClick={() => setExpandedReplaced(prev => ({ ...prev, [turn.id]: !prev[turn.id] }))}><Icon name="chev" sm />{collapsed ? __t("展开旧版本") : __t("收起旧版本")}</button> : null}
                          {!collapsed && (turn.swipes?.length || 0) > 0 ? <span className="pill plain" style={{ fontSize: "10px" }}>{__t("备选 {0}", [turn.swipes!.length])}</span> : null}
                          {!collapsed ? <button className="turn-diff plain" type="button" onClick={() => setEditTurnId(turn.id)} aria-label={__t("编辑第 ") + (turn.index + 1) + __t(" 回合正文与备选")}><Icon name="edit" sm />{__t("编辑正文")}</button> : null}
                        </div>
                        {!collapsed ? (<>
                        {failureMessages.length > 0 ? (
                          <div className="turn-error-detail" role="alert" aria-label={__t("本轮失败原因")}>
                            <div className="turn-error-detail-head"><Icon name="alert" sm />{__t("失败原因")}</div>
                            <ul>{failureMessages.map((msg, i) => <li key={i}>{msg}</li>)}</ul>
                          </div>
                        ) : null}
                        {parts ? (
                          <div className="input-stack" role="group" aria-label={__t("本轮多段输入")}>
                            {parts.map((p, i) => {
                              const group = partGroup(p.kind);
                              const who = p.kind === "character"
                                ? ((p.characterId === playerId ? __t("我 · ") : "") + (characterMap.get(p.characterId || "")?.name || p.characterId || __t("用户")))
                                : p.kind === "action" ? __t("动作 / 环境") : p.kind === "narration" ? __t("旁白") : __t("导演");
                              return <div className={"input-seg seg-" + group} data-group={group} key={i}><span className="who">{who}</span><span className="seg-copy">{p.text}</span></div>;
                            })}
                          </div>
                        ) : turn.input ? (() => {
                          const isRoleMsg = turn.speaker !== "director" && turn.speaker !== "narrator";
                          return <div className={"input-line" + (isRoleMsg ? " user-msg" : "")}><span className="who">{turn.speaker === "director" ? __t("导演") : turn.speaker === "narrator" ? __t("旁白") : ((turn.speaker === playerId ? __t("我 · ") : "") + (characterMap.get(turn.speaker)?.name || __t("用户")))}</span><span>{turn.input}</span></div>;
                        })() : null}
                        <div className="blocks">
                          {turn.blocks.map((b, i) => {
                            if (b.kind === "narration") { const text = postprocessOn ? normalizeStageText(b.text, "narration") : b.text; return <p className="narration" key={i}>{text || b.text}</p>; }
                            if (b.kind === "action") { const text = postprocessOn ? normalizeStageText(b.text, "action") : b.text; return <p className="action" key={i}>{text || b.text}</p>; }
                            const c = characterMap.get(b.characterId);
                            const role = isPlayerView && b.characterId !== playerId ? "" : String((c?.profile as Record<string, unknown> | undefined)?.role || "");
                            const speakerName = c?.name || b.characterId;
                            const color = colorsOn ? characterColor(b.characterId, characters.findIndex(x => x.id === b.characterId)) : "";
                            const lineText = postprocessOn ? normalizeStageText(b.text, "dialogue", speakerName) : b.text;
                            return (
                              <div key={i} className={"dialogue" + (c?.tier === "lead" ? " lead" : "") + (colorsOn ? " colored" : "")} style={color ? ({ "--speaker-color": color } as CSSProperties) : undefined}>
                                <span className="avatar" aria-hidden="true">{safeImageSrc(c?.avatar) ? <img src={safeImageSrc(c?.avatar)} alt="" /> : (c?.name || "?").slice(0, 1)}</span>
                                <div><div className="speaker"><span className="name">{speakerName}</span>{role ? <span className="sub">{role}</span> : null}</div>
                                  <p className="line">“{lineText || b.text}”</p></div>
                              </div>
                            );
                          })}
                        </div>
                        </>) : null}
                      </article>
                    );
                  })}
                  {sceneTurns.length === 0 ? (
                    <div className="opening-panel">
                      <div className="opening-title">{__t("本场尚未开始")}</div>
                      <div className="opening-sub">{__t("可以让 AI 根据剧本前提、本场目的与在场角色写一段开场；也可以直接在下方写下你自己的想法，或先从右栏查看人物与设定。")}</div>
                      <div className="opening-actions">
                        <button className="btn primary" type="button" disabled={busy || sceneDone || !scene} onClick={() => void submitTurn({ opening: true })}><Icon name="book" sm />{busy ? __t("AI 正在写开场…") : __t("AI 写开场")}</button>
                        <span className="opening-hint">{__t("生成后成为第一回合，可点回合上的「编辑正文」修改或生成备选；不生成也可以直接自己写第一句。")}</span>
                      </div>
                    </div>
                  ) : null}
                  {busy && stagePreview ? <article className="stage-stream" aria-live="polite"><div className="stage-stream-head"><span className="spinner" aria-hidden="true"></span>{__t("主演出流式草稿 · 整段 JSON 校验通过前不入库")}</div><pre className="stage-stream-text">{stagePreview}</pre></article> : null}
                  {autoRunPreview ? <article className="stage-stream auto-run-stage-stream" aria-live="polite"><div className="stage-stream-head"><span className="spinner" aria-hidden="true"></span>{__t("连续自动演出 · 实时草稿（整段校验通过并写入历史前仅作展示）")}</div><pre className="stage-stream-text">{autoRunPreview}</pre></article> : null}
                </div>
                <div className={"sending" + (busy ? " show" : "")} role="status" aria-live="polite"><span className="spinner" aria-hidden="true"></span><span>{busyMessage || __t("主演出与场记校验中…")}</span></div>
                <div className="feed-end" aria-hidden="true">{__t("场次进行中")}</div>
              </div>
            </div>

            {showSuggestionBox ? (
              <div className="turn-suggest-wrap">
              <div className="turn-suggest" role="region" aria-label={__t("轮到你了 · 行动建议")}>
                <div className="turn-suggest-head">
                  <span className="turn-suggest-title">{__t("轮到你了 · {0}", [myCharacter?.name || __t("你")])}</span>
                </div>
                {suggestionLoading ? (
                  <div className="turn-suggest-loading"><span className="spinner" aria-hidden="true"></span>{__t("正在准备行动建议…")}</div>
                ) : (
                  <ul className="turn-suggest-list">
                    {(suggestionOptions && suggestionOptions.turnId === latestTurn?.id ? suggestionOptions.options : []).map((opt, idx) => (
                      <li className="turn-suggest-item" key={idx}>
                        <span className="suggest-num" aria-hidden="true">{idx + 1}</span>
                        <button className="suggest-opt" type="button" onClick={() => fillSuggestion(opt)} aria-label={__t("填入输入框：") + opt.text}>
                          <span className="suggest-text">{opt.text}</span>
                          {opt.cost ? <span className="suggest-cost">{__t("代价：{0}", [opt.cost])}</span> : null}
                        </button>
                        <button className="suggest-send" type="button" disabled={busy || sceneDone} onClick={() => sendSuggestion(opt)} aria-label={__t("直接发送：") + opt.text}>{__t("发送")}</button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              </div>
            ) : null}

            <div className="composer-wrap">
              <form className="composer" onSubmit={(e) => { e.preventDefault(); submitInput(); }} aria-label={__t("导演台")}>
                {composerIsMonologue || !multiInputOpen ? (
                <div>
                <div className="speaker-row" role="group" aria-label={__t("本轮输入")}>
                  <span className="label">{composerIsMonologue ? __t("本轮心声") : __t("本轮说者")}</span>
                  {composerIsMonologue
                    ? <span className="label mono-label">{__t("我 · {0}（仅你可见）", [myCharacter?.name])}</span>
                    : speakerOptions.map(opt => (
                      <button key={opt.id} className={"chip-btn" + (opt.mine ? " mine" : "")} type="button" aria-pressed={speaker === opt.id} onClick={() => { setComposerMode("act"); setSpeaker(opt.id); }}>{opt.label}</button>
                    ))}
                  {!composerIsMonologue && playerId && !playerInCast ? <span className="label" title={__t("可在右栏「状态」的人物表里把 ta 召回 / 加入本场")}>{__t("我的角色「{0}」未在本场", [characterMap.get(playerId)?.name || playerId])}</span> : null}
                  <span className="speaker-spacer"></span>
                  {!composerIsMonologue ? <button className="multi-open" type="button" onClick={openMultiInput} title={__t("把这一轮拆成角色、动作 / 环境、旁白与导演指令，仍然只发送一个回合")}>{__t("＋ 加一段")}</button> : null}
                  {myCharacter ? <button className={"chip-btn mono-toggle" + (composerIsMonologue ? " mono-on" : "")} type="button" aria-pressed={composerIsMonologue} aria-label={composerIsMonologue ? __t("切换到行动 / 对白模式") : __t("切换到心声 / 内心独白模式")} onClick={toggleComposerMode}>{composerIsMonologue ? __t("返回行动 / 对白") : __t("心声 / 独白")}</button> : null}
                </div>
                <label className="sr-only" htmlFor="composerInput">{__t("本轮输入")}</label>
                <textarea id="composerInput" ref={inputRef} rows={2} disabled={sceneDone} value={input} onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); submitInput(); } }}
                  placeholder={sceneDone ? (composerIsMonologue ? __t("本场已结束，不能再记录心声") : __t("本场已结束，不能再发送回合")) : composerIsMonologue ? __t("写下「") + (myCharacter?.name || __t("你")) + __t("」的心里话（仅你可见，不会出现在舞台正文，不影响状态）……（Ctrl + Enter 保存）") : playerId && speaker === playerId ? __t("以 ") + (characterMap.get(speaker)?.name || __t("我的角色")) + __t(" 的身份说话或行动……（Ctrl + Enter 发送）") : __t("写一句导演指令，或让角色开口……（Ctrl + Enter 发送）")}></textarea>
                </div>
                ) : (
                <div className="multi-composer">
                  <div className="multi-head">
                    <span className="label">{__t("本轮输入 · 多段")}</span>
                    <span className="multi-rule">{__t("同一拍可同时写角色、动作 / 环境、旁白与导演指令；整轮只产生 1 个回合、1 次场记校验。")}</span>
                    <span className="multi-head-actions">
                      <button className="mini" type="button" onClick={() => { setMultiInputOpen(false); window.setTimeout(() => inputRef.current?.focus(), 0); }}>{__t("切回单段")}</button>
                    </span>
                  </div>
                  <div className="seg-list" aria-label={__t("多段输入列表")}>
                    {inputParts.map((p, idx) => (
                      <div key={p.id} className="seg-row" data-group={partGroup(p.kind)} data-kind={p.kind}>
                        <SelectCombo className="seg-kind" ariaLabel={__t("段类型")} value={partKindValue(p)} options={partKindOptionsFor(p)} onChange={(v) => changePartType(p.id, v)} disabled={sceneDone} />
                        <textarea id={"part-text-" + p.id} className="seg-text" rows={1} disabled={sceneDone} value={p.text} aria-label={__t("段内容")} placeholder={partPlaceholder(p)}
                          onChange={(e) => { const el = e.currentTarget; const val = el.value; setInputParts(prev => prev.map(x => x.id === p.id ? { ...x, text: val } : x)); autoGrowTextarea(el); }}
                          onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); submitInput(); } }} />
                        <div className="seg-tools">
                          <button className="seg-tool" type="button" disabled={sceneDone || idx === 0} aria-label={__t("上移这一段")} title={__t("上移这一段")} onClick={() => moveInputPart(p.id, -1)}><Icon name="chev" sm className="flip" /></button>
                          <button className="seg-tool" type="button" disabled={sceneDone || idx === inputParts.length - 1} aria-label={__t("下移这一段")} title={__t("下移这一段")} onClick={() => moveInputPart(p.id, 1)}><Icon name="chev" sm /></button>
                          <button className="seg-tool" type="button" disabled={sceneDone || inputParts.length <= 1} aria-label={__t("删除这一段")} title={__t("删除这一段")} onClick={() => removeInputPart(p.id)}><Icon name="x" sm /></button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="multi-foot">
                    <button className="add-seg" type="button" disabled={sceneDone} onClick={() => addInputPart()}>{__t("＋ 加一段")}</button>
                    <span className="multi-hint">{__t("每段单独选身份 · 可上下调整顺序 · Ctrl + Enter 发送本轮")}</span>
                  </div>
                </div>
                )}
                <div className="composer-foot">
                  <div className="quick-actions">
                    <button className="quick" type="button" aria-label={__t("快捷指令：让某人开口")} onClick={() => { const names = onstage.map(c => c.name); if (!names.length) { showToast(__t("本场没有在场角色")); return; } quickSpeakerRef.current = (quickSpeakerRef.current + 1) % names.length; const nm = names[quickSpeakerRef.current]!; setComposerMode("act"); setMultiInputOpen(false); setSpeaker("director"); setInput(__t("让") + nm + __t("开口：就当前的情境说一句自然的话。")); window.setTimeout(() => inputRef.current?.focus(), 0); showToast(__t("已填入：让 ") + nm + __t(" 开口")); }}><Icon name="users" sm />{__t("让某人开口")}</button>
                    {QUICK_DIRECTIONS.map(q => <button key={q.id} className="quick" type="button" aria-label={__t("快捷指令：") + __t(q.label)} onClick={() => { setComposerMode("act"); setMultiInputOpen(false); setInput(__t(q.text)); window.setTimeout(() => inputRef.current?.focus(), 0); }}><Icon name={q.icon} sm />{__t(q.label)}</button>)}
                    <button className="quick" type="button" onClick={() => { if (!latestTurn) { showToast(__t("没有可重新生成的回合")); return; } if ((latestTurn.stateResult?.status || "ok") === "replaced") { showToast(__t("该回合已被替换")); return; } setRegenTurnId(latestTurn.id); }}><Icon name="refresh" sm />{__t("重新生成上回合")}</button>
                    <button className="quick" type="button" onClick={() => setDrawer({ kind: "inspector" })}><Icon name="layers" sm />{__t("上下文")}</button>
                  </div>
                  <span className="spacer"></span>
                  <button className="send-btn" type="submit" disabled={busy || sceneDone} aria-label={composerIsMonologue ? __t("保存心声（仅你可见）") : __t("发送本轮输入")}><Icon name="arrow-up" /></button>
                </div>
              </form>
              <div className="composer-hint"><span>{__t("回合 {0}· {1}", [String(sceneTurns.length).padStart(2, "0"), sceneDone ? __t("本场已结束") : __t("本场进行中")])}</span><span className="composer-hint-right"><label className="hint-switch" title={__t("只控制本剧本的行动建议；全局开关在 设置 → 界面与舞台")}><input type="checkbox" role="switch" checked={scriptSuggestionsEnabled} onChange={(e) => void toggleScriptSuggestions(e.target.checked)} aria-label={__t("本剧行动建议")} /><span className="switch-track" aria-hidden="true"><span className="switch-thumb"></span></span><span>{__t("本剧行动建议")}</span></label><span>{__t("注入上限")} {budget.total || 3500} {__t("token · Ctrl + Enter 发送")} · <button className="suggest-toggle" type="button" onClick={() => setAutoRunOpen(true)} disabled={busy || sceneDone} aria-label={__t("连续自动演出")}>{__t("自动演出")}</button></span></span></div>
            </div>
          </section>

          <aside className="rail" id="rail" aria-label={__t("剧本资料面板")} inert={narrow && !railOpen}>
            {!narrow ? <div className="rail-resizer" role="separator" aria-orientation="vertical" aria-label={__t("调整状态栏宽度")} aria-controls="rail" aria-valuemin={RAIL_WIDTH_MIN} aria-valuemax={railWidthMaxFor(viewportW)} aria-valuenow={railWidthApplied} tabIndex={0} title={__t("拖动调整宽度（双击恢复默认）")}
              onPointerDown={onRailResizeStart} onPointerMove={onRailResizeMove} onPointerUp={onRailResizeEnd} onPointerCancel={onRailResizeEnd}
              onDoubleClick={() => commitRailWidth(RAIL_WIDTH_DEFAULT)}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 48 : 16;
                if (e.key === "ArrowLeft") { e.preventDefault(); commitRailWidth(railWidthApplied + step); }
                else if (e.key === "ArrowRight") { e.preventDefault(); commitRailWidth(railWidthApplied - step); }
                else if (e.key === "Home") { e.preventDefault(); commitRailWidth(RAIL_WIDTH_MIN); }
                else if (e.key === "End") { e.preventDefault(); commitRailWidth(railWidthMaxFor(viewportW)); }
                else if (e.key === "Enter") { e.preventDefault(); commitRailWidth(RAIL_WIDTH_DEFAULT); }
              }} /> : null}
            <div className="rail-head">
              <div className="rail-title">{__t("状态")}<span className="rail-live"><span className="dot ok"></span>{__t("实时")}</span></div>
              <button className="iconbtn side-close" type="button" aria-label={__t("收起状态面板")} style={{ width: 32, height: 32 }} onClick={closeRail}><Icon name="x" sm /></button>
            </div>
            <div className={"rail-view-banner" + (isPlayerView ? " player" : "")} role="note">
              {isPlayerView ? __t("我的视角 · ") + (myCharacter?.name || __t("我的角色")) + __t("：仅显示 ta 已知的事实与可见的关系变化；线索备注、他人档案与计划中人物已隐藏。") : __t("导演视角 · 全知：显示全部事实、线索备注、人物档案与状态变化。")}
            </div>
            <div className="rail-tabs" role="tablist" aria-label={__t("剧本资料分段")}>
              {(["roles", "lore", "threads", "inner"] as const).filter(t => t !== "inner" || (isPlayerView && !!myCharacter)).map(t => {
                const label = t === "roles" ? __t("角色") : t === "lore" ? __t("设定") : t === "inner" ? __t("心声") : __t("线索与事实");
                const count = t === "roles" ? (isPlayerView ? onstage.length + othersForView.length : characters.length) : t === "lore" ? lore.length : t === "inner" ? monologues.length : threadsForView.length + factsForView.length;
                return (
                  <button key={t} className="rail-tab" type="button" role="tab" id={"tab-" + t} aria-controls={"panel-" + t} aria-selected={railTab === t} tabIndex={railTab === t ? 0 : -1} onClick={() => setRailTab(t)} onKeyDown={(e) => onTabKeyDown(e, t)}>{label} <span className="n">{count}</span></button>
                );
              })}
            </div>
            <div className="rail-body">
              <section className="rail-panel" role="tabpanel" id="panel-roles" aria-labelledby="tab-roles" hidden={railTab !== "roles"}>
                <div className="rail-label"><span>{__t("在场角色")}</span><span style={{ display: "flex", gap: "6px", alignItems: "center" }}><span>{__t("{0}人", [onstage.length])}</span><button className="mini gold" type="button" onClick={() => setShowAddChar(true)}>{__t("＋ 新增")}</button></span></div>
                {onstage.map(c => {
                  const st = c.state; const statusKey = st?.aliveStatus || "alive"; const statusCls = ALIVE_CLASS[statusKey] || "ok";
                  const locName = locationMap.get(st?.locationId || "") || __t("未知");
                  const isMine = playerId === c.id;
                  const masked = isPlayerView && !isMine;
                  const rels = relationshipsForView(st?.relationships || [], isPlayerView, isMine, playerId).map(r => (r.target === playerId ? __t("对你") : (characterMap.get(r.target)?.name || r.target)) + " · " + r.stance + __t(" · 信任 ") + (r.trust > 0 ? "+" : "") + r.trust);
                  const knows = (st?.knows || []).map(id => factMap.get(id) || id);
                  return (
                    <div className="char-card" key={c.id}>
                      <div className="char-top"><span className={"char-avatar" + (c.tier === "lead" ? " gold" : "")} aria-hidden="true">{safeImageSrc(c.avatar) ? <img src={safeImageSrc(c.avatar)} alt="" /> : c.name.slice(0, 1)}</span>
                        <div className="char-name-wrap"><div className="char-name">{c.name}</div><div className="char-role">{masked ? __t("在场") : <>{String((c.profile as Record<string, unknown>).role || __t("角色"))} · <span className={"tier-tag " + c.tier}>{__t(TIER_LABEL[c.tier])}</span></>}{isMine ? <span className="mine-tag">{__t("我的角色")}</span> : null}</div></div>
                        <span className={"char-status " + statusCls}><span className={"dot " + statusCls}></span>{__t(ALIVE_LABEL[statusKey] || statusKey)}</span></div>
                      <div className="char-fields">
                        <div className="char-field"><span className="k">{__t("地点")}</span><span className="v">{locName}</span></div>
                        {st?.mood ? <div className="char-field"><span className="k">{__t("情绪")}</span><span className="v">{st.mood}</span></div> : null}
                        {!masked && st && st.goals.length ? <div className="char-field"><span className="k">{__t("目标")}</span><span className="v">{st.goals.map(g => <span className="chip-inline" key={g}>{g}</span>)}</span></div> : null}
                        {!masked && st && st.conditions.length ? <div className="char-field"><span className="k">{__t("状况")}</span><span className="v">{st.conditions.map(g => <span className="chip-inline" key={g}>{g}</span>)}</span></div> : null}
                        {!masked && st && st.inventory.length ? <div className="char-field"><span className="k">{__t("携带")}</span><span className="v">{st.inventory.map(g => <span className="chip-inline" key={g}>{g}</span>)}</span></div> : null}
                        {rels.length ? <div className="char-field"><span className="k">{__t("关系")}</span><span className="v">{rels.join("；")}</span></div> : null}
                        {!masked && knows.length ? <KnownFacts facts={knows} /> : null}
                      </div>
                      <div className="char-foot">
                        {playerId === c.id
                          ? <button type="button" onClick={() => void setMyCharacter(null)}>{__t("取消我的角色")}</button>
                          : <button type="button" onClick={() => void setMyCharacter(c)}>{__t("设为我的角色")}</button>}
                        {c.tier !== "lead" ? <button type="button" onClick={() => void promote(c)}><Icon name="arrow-up" sm />{__t(NEXT_TIER_SHORT[c.tier])}</button> : null}
                      </div>
                    </div>
                  );
                })}
                {onstage.length === 0 ? <div className="rail-empty">{__t("本场没有登记在场角色。")}</div> : null}
                <div className="rail-label" style={{ marginTop: 14 }}><span>{__t("其他人物")}</span><span>{othersForView.length}</span></div>
                {othersForView.map(c => {
                  const masked = isPlayerView && c.id !== playerId;
                  const lifeLabel = c.lifecycle === "archived" ? __t("已归档") : c.lifecycle === "planned" ? __t("计划中") : __t("未在场"); const lifeCls = c.lifecycle === "active" ? "info" : "plain";
                  return (
                    <div className="person-row" key={c.id}>
                      <div className="person-info"><div className="person-name">{c.name} {!masked ? <span className={"tier-tag " + c.tier}>{__t(TIER_LABEL[c.tier])}</span> : null}{playerId === c.id ? <span className="mine-tag">{__t("我的角色")}</span> : null}{!masked ? <span className={"pill " + lifeCls} style={{ fontSize: 10, padding: "1px 6px" }}>{lifeLabel}</span> : null}</div>{!masked ? <div className="person-desc">{String((c.profile as Record<string, unknown>).role || __t("角色"))}{c.purpose ? " · " + c.purpose : ""}</div> : null}</div>
                      <div className="person-actions">
                        {playerId === c.id ? <button className="mini" type="button" onClick={() => void setMyCharacter(null)}>{__t("取消我的角色")}</button> : <button className="mini gold" type="button" onClick={() => void setMyCharacter(c)}>{__t("设为我的角色")}</button>}
                        <button className="mini" type="button" onClick={() => void recall(c)}>{__t("召回")}</button>
                        {NEXT_TIER[c.tier] ? <button className="mini gold" type="button" onClick={() => void promote(c)}>{__t("提升")}</button> : null}
                      </div>
                    </div>
                  );
                })}
                {othersForView.length === 0 ? <div className="rail-empty">{__t("没有其他人物。")}</div> : null}
                <div className="ensemble-note"><b>{__t("群像（非角色）")}</b>{__t("：{0}。不建角色卡、不占角色状态卡预算；被点名互动时才具名化为场次人物。", [scene && scene.ensemble.length ? scene.ensemble.join("；") : __t("本场暂无群像登记")])}</div>
                <div className="rail-label" style={{ marginTop: 12 }}><span>{__t("人物确认处")}</span><span>{__t("场末")}</span></div>
                <div className="ensemble-note"><b>{__t("场末确认条")}</b>{__t("：本场新具名人物（场次人物）→ 模型建议提升为章节人物 / 保持并自动归档；用户点「提升」或「归档」确认。任意人物也可在上方列表随时召回或直接提升。")}</div>
              </section>
              <section className="rail-panel" role="tabpanel" id="panel-lore" aria-labelledby="tab-lore" hidden={railTab !== "lore"}>
                <div className="rail-label"><span>{__t("剧本设定")}</span><span>{__t("{0}条", [lore.length])}</span></div>
                <div className="lore-note">{__t("设定是剧本的静态资料，默认不常驻；只有按场次检索命中的条目才注入，并受 lore {0}token 上限约束。", [budget.lore || 500])}</div>
                {lore.map(l => (
                  <article className="lore-item" key={l.id}>
                    <div className="lore-head"><span className="lore-title">{l.title}</span><span className={"pill " + (l.constant ? "info" : "plain")}>{l.constant ? __t("常驻") : __t("按需检索")}</span></div>
                    <p className="lore-text">{l.content}</p>
                    <div className="lore-meta">{__t("关键词：{0}{1}", [l.keys.length ? l.keys.join(" · ") : __t("（无）"), l.constant ? __t("｜constant · 每轮必带") : ""])}</div>
                  </article>
                ))}
                {lore.length === 0 ? <div className="rail-empty">{__t("尚无设定条目。")}</div> : null}
              </section>
              <section className="rail-panel" role="tabpanel" id="panel-threads" aria-labelledby="tab-threads" hidden={railTab !== "threads"}>
                {isPlayerView ? <div className="rail-view-note">{__t("我的视角 · 仅显示「{0}」已知的事实；线索备注已隐藏。", [myCharacter?.name || __t("你的角色")])}</div> : null}
                <div className="rail-label"><span>{__t("未结线索")}</span><span>{threads.filter(t => t.status === "open" || t.status === "advanced").length}</span></div>
                {threads.filter(t => t.status === "open" || t.status === "advanced").map(t => (
                  <div className="thread-item" key={t.id}><span className={"dot " + (t.status === "open" ? "gold" : "info")} style={{ marginTop: 6 }}></span><div><div className="thread-title">{t.title}</div>{!isPlayerView && t.note ? <div className="thread-note">{t.note}</div> : null}</div><span className={"pill " + (t.status === "open" ? "gold" : "info")}>{t.status === "open" ? __t("进行中") : __t("已推进")}</span></div>
                ))}
                {threads.filter(t => t.status === "open" || t.status === "advanced").length === 0 ? <div className="rail-empty">{__t("暂无未结线索。")}</div> : null}
                <div className="rail-label" style={{ marginTop: 14 }}><span>{__t("关键事实")}</span><span>{factsForView.length}</span></div>
                {factsForView.map(f => <div className="fact-item" key={f.id}><span className="fact-text">{f.content}</span>{!isPlayerView ? <span className="fact-know">{__t("知：{0}", [f.knownBy.map(id => characterMap.get(id)?.name || id).join("、") || "—"])}</span> : null}</div>)}
                {factsForView.length === 0 ? <div className="rail-empty">{isPlayerView ? __t("我的角色还没有已知的事实。") : __t("暂无事实。")}</div> : null}
              </section>
              {isPlayerView && myCharacter ? (
                <section className="rail-panel" role="tabpanel" id="panel-inner" aria-labelledby="tab-inner" hidden={railTab !== "inner"}>
                  <div className="rail-view-note">{__t("只保存在本机、仅当前「我的角色」可见（{0}）；不进入舞台正文，也不改变状态与事件。", [myCharacter.name])}</div>
                  <div className="rail-label"><span>{__t("你的心声")}</span><span>{__t("{0}条", [monologues.length])}</span></div>
                  {monologues.length === 0 ? <div className="rail-empty">{__t("还没有记录心声。在输入区切到「心声 / 独白」写下只对自己说的话。")}</div> : monologues.map(m => (
                    <div className="mono-item" key={m.id}>
                      <div className="mono-meta"><span>{scenes.find(s => s.id === m.sceneId)?.title || m.sceneId}</span><span>{m.createdAt ? new Date(m.createdAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }) : ""}</span></div>
                      <div className="mono-text">{m.text}</div>
                      <div className="mono-actions"><button className="mini" type="button" onClick={() => void deleteMonologue(m.id)} aria-label={__t("删除这条心声")}>{__t("删除")}</button></div>
                    </div>
                  ))}
                </section>
              ) : null}
            </div>
            <div className="rail-foot">
              <button className="btn sm ghost block" type="button" onClick={() => setDrawer({ kind: "inspector" })} style={{ justifyContent: "flex-start" }}><Icon name="eye" sm />{__t("上下文检查器")}</button>
              <p className="sidebar-note" style={{ padding: "6px 4px 0", margin: 0 }}>{__t("状态由场记提取并经代码校验；你的操作会记为事件，同样可撤销。")}</p>
            </div>
          </aside>
        </div>
      </div>

      <div className={"scrim" + (showScrim ? " show" : "")} onClick={onScrimClick} />
      <Toast message={toast} />

      <aside className={"drawer" + (drawer?.kind === "diff" ? " open" : "")} id="drawer-diff" role="dialog" aria-modal="true" aria-labelledby="diffTitle" aria-hidden={drawer?.kind === "diff" ? "false" : "true"} inert={drawer?.kind !== "diff"}>
        <header className="drawer-head">
          <div><h2 className="drawer-title" id="diffTitle">{__t("本轮状态变化")}</h2>
            <p className="drawer-sub">{diffTurnObj ? __t("回合 ") + String(diffTurnObj.index + 1).padStart(2, "0") + __t(" · 事件 #") + diffSeq + " · " + (diffStatus === "ok" ? __t("模型来源 · 证据片段已通过校验") : diffStatus) : __t("尚未选择回合")}</p></div>
          <button className="iconbtn" type="button" data-close-drawer aria-label={__t("关闭状态变化面板")} onClick={() => setDrawer(null)}><Icon name="x" /></button>
        </header>
        <div className="drawer-body">
          <div className="drawer-sec">
            <h3>{__t("场记提取 · {0}条操作{1}", [diffItems.length, isPlayerView ? __t("（我的视角）") : ""])}</h3>
            {isPlayerView ? <div className="insp-note" style={{ marginBottom: "8px" }}>{__t("我的视角 · 仅显示与你相关或你已知的状态变化；其他人的状态、线索备注与未公开事实已隐藏。")}</div> : null}
            {diffItems.length === 0 ? <div className="rail-empty">{isPlayerView ? __t("本回合没有与你相关或你已知的状态变化。") : __t("本回合没有状态变化。")}</div> : diffRows.map(({ item: d, index: i }) => {
              const key = diffSeq + ":" + i; const undone = !!undoneOps[key];
              const rel = relationshipDiffParts(d, playerId, id => characterMap.get(id)?.name || id);
              const actorIsMe = !!playerId && d.characterId === playerId;
              const who = actorIsMe ? __t("你") : (d.characterId ? (characterMap.get(d.characterId)?.name || d.characterId) : __t("场记"));
              return (
                <div className={"diff-item" + (undone ? " undone" : "")} key={key}>
                  <div className="diff-main">
                    <div className="diff-line"><span className="who">{rel ? rel.who : who}</span><span>{rel ? rel.label : (__t(KIND_LABEL[d.kind] || d.kind))}</span><span className="diff-before">{rel ? rel.beforeTrust : fmtSide(d.kind, d.before)}</span><span className="diff-arrow" aria-hidden="true">→</span><span className="diff-after">{rel ? rel.afterTrust : fmtSide(d.kind, d.after)}</span></div>
                    {d.evidence ? <div className="diff-evidence"><span className="diff-evidence-label">{__t("证据：")}</span>{d.evidence}</div> : null}
                    <div className="diff-seq">{__t("事件 #{0}· 操作 {1}/{2}· {3}", [d.seq, i + 1, diffAll.length, d.kind])}</div>
                  </div>
                  <button className="btn sm danger diff-undo" type="button" aria-pressed={undone || IRREVERSIBLE_KINDS.has(d.kind)} disabled={undone || IRREVERSIBLE_KINDS.has(d.kind)} title={IRREVERSIBLE_KINDS.has(d.kind) ? __t("该操作不可撤销") : undefined} onClick={() => void undoOp(d.seq, i)}>{IRREVERSIBLE_KINDS.has(d.kind) ? __t("不可撤销") : undone ? __t("已撤销") : __t("撤销")}</button>
                </div>
              );
            })}
          </div>
          <div className="insp-note"><b>{__t("撤销规则：")}</b>{__t("撤销不会删除历史事件；它会以一条新的 system 事件把对应字段恢复为变化前的值。同一回合的其余操作不受影响。")}</div>
          <div className="diff-actions">
            <button className="btn sm danger" type="button" disabled={!diffAll.length || allUndone} onClick={() => void undoAll()}>{__t("全部撤销")}</button>
            <button className="btn sm ghost" type="button" onClick={() => setDrawer(null)}>{__t("关闭")}</button>
          </div>
        </div>
      </aside>

      <aside className={"drawer wide" + (drawer?.kind === "inspector" ? " open" : "")} id="drawer-inspector" role="dialog" aria-modal="true" aria-labelledby="inspTitle" aria-hidden={drawer?.kind === "inspector" ? "false" : "true"} inert={drawer?.kind !== "inspector"}>
        <header className="drawer-head">
          <div><h2 className="drawer-title" id="inspTitle">{__t("上下文检查器")}</h2><p className="drawer-sub">{inspectorTurn ? __t("回合 ") + String(inspectorTurn.index + 1).padStart(2, "0") + __t(" · 本轮注入 ") + inspTotal + " token" : __t("尚无回合")}</p></div>
          <button className="iconbtn" type="button" data-close-drawer aria-label={__t("关闭上下文检查器")} onClick={() => setDrawer(null)}><Icon name="x" /></button>
        </header>
        <div className="drawer-body">
          {!inspectorTurn ? <div className="rail-empty">{__t("还没有回合记录。先在舞台演一轮，检查器会记录每段注入、用量与裁剪。")}</div> : (
            <>
              <div className="drawer-sec">
                <div className="insp-summary"><span className="insp-total">{inspTotal}<small>{__t("/ {0}token 上限 · {1}%", [inspTotalCap, inspPct])}</small></span><span className={"pill " + (inspTotal > inspTotalCap ? "danger" : dropped.length ? "warn" : "ok")}>{inspTotal > inspTotalCap ? __t("超出预算") : dropped.length ? __t("预算内 · 有裁剪") : __t("预算内 · 无裁剪")}</span></div>
                <div className="meter" aria-hidden="true"><i style={{ width: inspPct + "%" }}></i></div>
                <div className="insp-list" role="table" aria-label={__t("本轮上下文各段落用量")}>
                  <div className="insp-row head" role="row"><span role="columnheader">{__t("段落")}</span><span role="columnheader">{__t("用量 / 上限")}</span><span role="columnheader">{__t("占比")}</span><span role="columnheader">{__t("说明")}</span></div>
                  {inspRows.map(row => { const tokens = tokenOf(row.key); const pct = Math.min(100, Math.round(tokens / (row.cap || 1) * 100)); return (
                    <div className={"insp-row" + (row.required ? " required" : "")} role="row" key={row.key}>
                      <span className="rk" role="cell">{row.label}{row.required ? <span className="req-badge">{__t("必带")}</span> : null}</span><span className="rt" role="cell"><b>{tokens}</b> / {row.cap}</span>
                      <span className="rbar" aria-hidden="true"><i style={{ width: pct + "%" }}></i></span><span className="rp" role="cell">{row.req}</span>
                    </div>
                  ); })}
                </div>
                <div className="insp-note"><b>{__t("裁剪顺序（超预算时）：")}</b>{__t("先砍 设定检索 → 再砍 最近原文里最旧的（至少保留最近 3 条）→ 再砍 摘要。必带 1–4 段永不裁剪。{0}", [dropped.length ? __t(" 本轮裁剪记录见下方。") : __t(" 当前未触发裁剪，dropped 为空。")])}</div>
              </div>
              <div className="drawer-sec">
                <details className="prompt-preview"><summary>{__t("查看本轮实际注入文本（系统部分）")}</summary><pre className="prompt-box">{inspManifest?.systemText || __t("（本轮未记录系统提示文本）")}</pre></details>
                <details className="prompt-preview"><summary>{__t("被裁掉的段落（dropped · {0}）", [dropped.length])}</summary><pre className="prompt-box">{dropped.length ? dropped.map(d => d.what + "：" + d.reason + (d.tokens ? "（" + d.tokens + " token）" : "")).join("\n") : __t("（无）本轮未触发任何裁剪。")}</pre></details>
              </div>
            </>
          )}
        </div>
      </aside>

      <aside className={"drawer" + (drawer?.kind === "events" ? " open" : "")} id="drawer-events" role="dialog" aria-modal="true" aria-labelledby="eventsTitle" aria-hidden={drawer?.kind === "events" ? "false" : "true"} inert={drawer?.kind !== "events"}>
        <header className="drawer-head">
          <div><h2 className="drawer-title" id="eventsTitle">{__t("事件日志")}</h2><p className="drawer-sub">{__t("只追加的事件流 · model / user / system · 新事件在上")}</p></div>
          <button className="iconbtn" type="button" data-close-drawer aria-label={__t("关闭事件日志")} onClick={() => setDrawer(null)}><Icon name="x" /></button>
        </header>
        <div className="drawer-body"><Suspense fallback={null}><EventsPanel scriptId={scriptId} branchId={branchId} open={drawer?.kind === "events"} refreshKey={(snap?.events?.length || 0) + ":" + (snap?.turns?.length || 0)} /></Suspense></div>
      </aside>
      {restartOpen ? (
        <div className="ws-overlay" role="dialog" aria-modal="true" aria-label={__t("重新开始确认")}>
          <div className="ws-modal">
            <h2>{__t("重新开始《{0}》？", [snap.script.title])}</h2>
            <p className="ws-hint">{__t("将清空本剧本的全部上下文与游玩进度：回合、事件、状态变化、摘要、心声、导演草案与额外分支，并把人物状态、事实、线索、章节与场次进度恢复到初始状态。此操作无法撤销。")}</p>
            {restartError ? <div className="ws-alert error" role="alert">{restartError}</div> : null}
            <p className="restart-dbl-hint">{__t("需双击「确认清空」才会生效（单击不会清空）")}</p>
            <div className="ws-actions">
              <button className="btn ghost" type="button" disabled={restarting} onClick={() => { if (!restarting) { setRestartOpen(false); setRestartError(""); } }}>{__t("取消")}</button>
              <button className="btn danger-solid" type="button" disabled={restarting} title={__t("双击确认清空")} onDoubleClick={() => void confirmRestart()}>{restarting ? __t("清空中…") : __t("确认清空")}</button>
            </div>
          </div>
        </div>
      ) : null}
      <Suspense fallback={null}>
      {showEditor ? <ScriptEditorModal key={scriptId} scriptId={scriptId} snap={snap} onClose={() => setShowEditor(false)} onReload={async () => { await loadSnapshot(scriptId); await reloadScripts(); }} showToast={showToast} /> : null}
      {showAddChar ? <AddCharacterModal scriptId={scriptId} scene={scene} onClose={() => setShowAddChar(false)} onSaved={async () => { await loadSnapshot(scriptId); }} showToast={showToast} /> : null}
      {endSceneOpen && scene ? <EndSceneModal scriptId={scriptId} sceneId={scene.id} sceneTitle={scene.title} onClose={() => setEndSceneOpen(false)} onDone={async () => { await loadSnapshot(scriptId); resetWrapHint(); }} showToast={showToast} /> : null}
      {autoRunOpen && scene ? <AutoRunNotice scriptId={scriptId} sceneId={scene.id} sceneTitle={scene.title} isPlayerView={isPlayerView} onClose={() => { setAutoRunOpen(false); setAutoRunPreview(""); }} onChanged={async () => { await loadSnapshot(scriptId); }} onLivePreview={setAutoRunPreview} /> : null}
      {editTurnId ? (() => { const turn = (snap?.turns || []).find(x => x.id === editTurnId); return turn ? <TurnEditModal scriptId={scriptId} turn={turn} isLatest={!!latestTurn && latestTurn.id === turn.id} sceneDone={!!sceneDone} characters={characters.map(c => ({ id: c.id, name: c.name }))} onClose={() => setEditTurnId(null)} onReload={async () => { await loadSnapshot(scriptId); }} showToast={showToast} /> : null; })() : null}
      {dialog === "branches" ? <BranchReplayModal scriptId={scriptId} currentBranchId={branchId} branches={branches} mainBranchId={mainBranchId} characters={characters.map(c => ({ id: c.id, name: c.name }))} locations={locations.map(l => ({ id: l.id, name: l.name }))} onClose={() => setDialog(null)} onSelectBranch={selectBranch} onChanged={async () => { await loadSnapshot(scriptId); }} showToast={showToast} /> : null}
      {regenTurnId ? (() => { const turn = (snap?.turns || []).find(x => x.id === regenTurnId); return turn ? <RegenerateModal scriptId={scriptId} turn={turn} scene={scene} characters={characters.map(c => ({ id: c.id, name: c.name }))} playerId={playerId} isPlayerView={isPlayerView} onClose={() => setRegenTurnId(null)} onDone={async (res) => { await loadSnapshot(scriptId); handleTurnDiff(res.turn.id, visibleDiffRows(res.diff || [], isPlayerView, playerId).length); }} showToast={showToast} /> : null; })() : null}
      </Suspense>
      {settingsEl}
      {dialog === "import" && scene ? <ImportModal scriptId={scriptId} sceneId={scene.id} onClose={() => setDialog(null)} onImported={async () => { await loadSnapshot(scriptId); }} showToast={showToast} /> : null}
    </>
    </ApiReactContext.Provider>
  );
}
