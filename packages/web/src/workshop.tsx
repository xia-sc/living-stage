// M4 剧本工坊：独立全屏五步流程（灵感种子 → 抽卡结果 → 我的角色 → 草案预览 → 进入第一场）。
// 确认发布前不写正式库；本地草稿只存 localStorage["lsp-workshop-drafts"]；发布走 /api/workshop/publish 事务。
import { useEffect, useMemo, useRef, useState } from "react";
import { t as __t, type Lang } from "./i18n.ts";
import { workshopDrawStream, workshopRedraw, workshopValidate, workshopPublish, isAbortError, useApi } from "./api.ts";
import type {
  WorkshopDraft, WorkshopSeed, WorkshopPublicDraft, WorkshopCastDraft, WorkshopSection, WorkshopValidationResult,
  WorkshopPublishResult, WorkshopChecks,
} from "./types.ts";

const DRAFTS_KEY = "lsp-workshop-drafts";
const CUSTOM_GENRES_KEY = "lsp-workshop-custom-genres";
const CUSTOM_TONES_KEY = "lsp-workshop-custom-tones";
const MODEL_STORAGE_KEY = "lsp-workshop-model";
const MAX_SAVED = 3;
const MAX_PREVIOUS = 3;
const MAX_CUSTOM_OPTIONS = 12;
function loadCustomOptions(key: string): string[] {
  try {
    const raw = localStorage.getItem(key); if (!raw) return [];
    const arr = JSON.parse(raw); if (!Array.isArray(arr)) return [];
    const out: string[] = [];
    for (const x of arr) { if (typeof x !== "string") continue; const s = x.trim().slice(0, 30); if (s && !out.includes(s)) out.push(s); if (out.length >= MAX_CUSTOM_OPTIONS) break; }
    return out;
  } catch { return []; }
}
function saveCustomOptions(key: string, list: string[]): void { try { localStorage.setItem(key, JSON.stringify(list.slice(0, MAX_CUSTOM_OPTIONS))); } catch { /* ignore quota */ } }

const GENRES = ["海港悬疑", "民国奇谭", "山野志怪", "都市怪谈", "学院推理", "旅途群像"];
const TONES = ["冷峻克制", "潮湿宿命", "荒诞幽默", "温柔奇想", "浓烈戏剧"];
const RANDOM_IDEAS = [
  "退潮后的海港，一座没人敲的钟楼自己响起三声。",
  "深山里的小客栈，每逢雨夜多出一间不存在的客房。",
  "旧城的当铺里，一件死当物品开始自己回到柜台。",
  "列车停运的雪夜，车站广播念出一个本该不存在的名字。",
];
const SECTION_LABEL: Record<WorkshopSection, string> = { public: "公开引子", cast: "人物", scene: "第一场", hidden: "隐藏真相", all: "整张故事卡" };
const TIER_OPTIONS = ["lead", "recurring", "arc"] as const;
const THREAD_STATUS = ["open", "advanced", "resolved", "abandoned"] as const;
const REVEAL_STAGES = ["hook", "mid", "twist"] as const;

interface SavedVersion { draft: WorkshopDraft; baseline: WorkshopDraft }
interface SavedEntry { draft: WorkshopDraft; baseline: WorkshopDraft; previous: SavedVersion[]; myCharacterRef: string; mode: "immersive" | "director"; updatedAt: string }

function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }
function emptySeed(): WorkshopSeed { return { idea: "", genres: [], tones: [], length: "one_chapter_one_scene", rating: "teen", language: "zh" }; }
function loadSaved(): SavedEntry[] {
  try {
    const raw = localStorage.getItem(DRAFTS_KEY); if (!raw) return [];
    const arr = JSON.parse(raw); if (!Array.isArray(arr)) return [];
    return arr.filter((x: any) => x && x.draft && typeof x.draft.draftId === "string" && x.draft.public && x.draft.hidden).slice(0, MAX_SAVED) as SavedEntry[];
  } catch { return []; }
}
function writeSaved(list: SavedEntry[]): void { try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(list.slice(0, MAX_SAVED))); } catch { /* ignore quota */ } }
function sameJson(a: unknown, b: unknown): boolean { return JSON.stringify(a) === JSON.stringify(b); }

/** 计算已编辑锁定路径（当前值 !== 生成基线）；重抽时服务端保留这些路径。 */
function computeLocks(cur: WorkshopDraft, base: WorkshopDraft): string[] {
  const out: string[] = [];
  const p = cur.public; const bp = base.public;
  for (const k of ["title", "premise", "intro", "tags", "style", "narratorTone", "rules"] as const) if (!sameJson(p[k], bp[k])) out.push("public." + k);
  if (!sameJson(p.locations, bp.locations)) {
    if (p.locations.length !== bp.locations.length) out.push("public.locations");
    p.locations.forEach((l, i) => { const bl = bp.locations[i]; if (!bl) return; for (const k of ["name", "description"] as const) if (l[k] !== bl[k]) out.push("public.locations." + i + "." + k); });
  }
  if (!sameJson(p.starterLore, bp.starterLore)) {
    if (p.starterLore.length !== bp.starterLore.length) out.push("public.starterLore");
    p.starterLore.forEach((l, i) => { if (!sameJson(l, bp.starterLore[i])) out.push("public.starterLore." + i); });
  }
  if (!sameJson(p.starterFacts, bp.starterFacts)) {
    if (p.starterFacts.length !== bp.starterFacts.length) out.push("public.starterFacts");
    p.starterFacts.forEach((l, i) => { if (!sameJson(l, bp.starterFacts[i])) out.push("public.starterFacts." + i); });
  }
  if (!sameJson(p.cast, bp.cast)) {
    p.cast.forEach((c, i) => {
      const bc = bp.cast[i]; if (!bc) return;
      for (const k of ["name", "role", "publicBio", "personality", "speechStyle", "tier", "initialLocationRef", "mood", "goals", "inventory"] as const) if (!sameJson(c[k], bc[k])) out.push("public.cast." + i + "." + k);
    });
  }
  for (const k of ["title", "locationRef", "time", "mood", "goal", "entryCondition", "exitCondition", "onstageRefs", "ensemble"] as const) if (!sameJson(p.openingScene[k], bp.openingScene[k])) out.push("public.openingScene." + k);
  const h = cur.hidden; const bh = base.hidden;
  for (const key of ["facts", "threads", "secrets"] as const) {
    if (!sameJson(h[key], bh[key])) {
      if (h[key].length !== bh[key].length) out.push("hidden." + key);
      h[key].forEach((item, i) => { if (!sameJson(item, bh[key][i])) out.push("hidden." + key + "." + i); });
    }
  }
  if (!sameJson(h.revealPlan, bh.revealPlan)) h.revealPlan.forEach((r, i) => { if (!sameJson(r, bh.revealPlan[i])) out.push("hidden.revealPlan." + i); });
  return out;
}
function getPath(obj: unknown, path: string): unknown {
  let cur: any = obj;
  for (const seg of path.split(".")) { if (cur === null || cur === undefined) return undefined; cur = cur[seg]; }
  return cur;
}
function setPath(obj: unknown, path: string, value: unknown): void {
  const segs = path.split("."); let cur: any = obj;
  for (let i = 0; i < segs.length - 1; i++) { if (cur === null || cur === undefined) return; cur = cur[segs[i]!]; }
  if (cur === null || cur === undefined) return;
  cur[segs[segs.length - 1]!] = value;
}

type Mutate = (fn: (draft: WorkshopDraft) => void) => void;
interface SecProps { draft: WorkshopDraft; mutate: Mutate }

function TInput({ label, value, onChange, maxLength, placeholder, textarea, rows, type }: { label: string; value: string; onChange: (v: string) => void; maxLength?: number; placeholder?: string; textarea?: boolean; rows?: number; type?: string }) {
  return (
    <label className="ws-field">
      <span>{label}</span>
      {textarea
        ? <textarea value={value} maxLength={maxLength} placeholder={placeholder} rows={rows || 3} onChange={(e) => onChange(e.target.value)} />
        : <input type={type || "text"} value={value} maxLength={maxLength} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}
    </label>
  );
}

function Chips({ label, options, custom, value, onChange, allowNone, onAdd, onDelete, addPlaceholder }: {
  label: string; options: readonly string[]; custom?: string[]; value: string[]; onChange: (next: string[]) => void; allowNone?: boolean;
  onAdd?: (v: string) => void; onDelete?: (v: string) => void; addPlaceholder?: string;
}) {
  const [draft, setDraft] = useState("");
  const toggle = (opt: string) => {
    const next = value.includes(opt) ? value.filter(x => x !== opt) : (allowNone === false ? [opt] : [...value, opt]);
    onChange(next);
  };
  const submit = () => {
    const v = draft.trim(); if (!v || !onAdd) return;
    onAdd(v); setDraft("");
  };
  return (
    <div className="ws-chips" role="group" aria-label={label}>
      <div className="ws-chips-label">{label}</div>
      <div className="ws-chip-row">
        {options.map(opt => <button key={opt} type="button" className={"ws-chip" + (value.includes(opt) ? " on" : "")} aria-pressed={value.includes(opt)} onClick={() => toggle(opt)}>{__t(opt)}</button>)}
        {(custom || []).map(opt => (
          <span className={"ws-chip-wrap" + (value.includes(opt) ? " on" : "")} key={opt}>
            <button type="button" className={"ws-chip" + (value.includes(opt) ? " on" : "")} aria-pressed={value.includes(opt)} onClick={() => toggle(opt)}>{opt}</button>
            {onDelete ? <button type="button" className="ws-chip-del" aria-label={__t("删除自定义选项：{0}", [opt])} title={__t("删除自定义选项：{0}", [opt])} onClick={() => onDelete(opt)}>×</button> : null}
          </span>
        ))}
      </div>
      {onAdd ? (
        <div className="ws-chip-add">
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={addPlaceholder} maxLength={30} aria-label={addPlaceholder} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } }} />
          <button type="button" className="btn sm ghost" disabled={!draft.trim()} onClick={submit}>{__t("添加")}</button>
        </div>
      ) : null}
    </div>
  );
}

function RefChips({ label, cast, value, onChange }: { label: string; cast: WorkshopCastDraft[]; value: string[]; onChange: (next: string[]) => void }) {
  const toggle = (ref: string) => onChange(value.includes(ref) ? value.filter(x => x !== ref) : [...value, ref]);
  return (
    <div className="ws-chips" role="group" aria-label={label}>
      <div className="ws-chips-label">{label}</div>
      <div className="ws-chip-row">
        {cast.map(c => <button key={c.ref} type="button" className={"ws-chip sm" + (value.includes(c.ref) ? " on" : "")} aria-pressed={value.includes(c.ref)} onClick={() => toggle(c.ref)}>{c.name}</button>)}
      </div>
    </div>
  );
}

function PremiseEditor({ draft, mutate }: SecProps) {
  const p = draft.public;
  const setP = (fn: (p: WorkshopPublicDraft) => void) => mutate(d => fn(d.public));
  return (
    <section className="ws-card ws-card-public">
      <div className="ws-card-head"><h2>{__t("公开引子")}</h2><span className="ws-badge gold">{__t("会出现在首页与剧本介绍")}</span></div>
      <TInput label={__t("标题")} value={p.title} maxLength={40} onChange={v => setP(x => { x.title = v; })} />
      <TInput label={__t("一句话前提")} value={p.premise} maxLength={80} onChange={v => setP(x => { x.premise = v; })} />
      <TInput label={__t("公开介绍（Markdown）")} value={p.intro} maxLength={1200} textarea rows={4} onChange={v => setP(x => { x.intro = v; })} />
      <TInput label={__t("题材 / 基调标签（逗号分隔）")} value={p.tags.join("，")} onChange={v => setP(x => { x.tags = v.split(/[,，]/).map(s => s.trim()).filter(Boolean).slice(0, 6); })} />
      <div className="ws-grid2">
        <TInput label={__t("文风")} value={p.style} maxLength={200} onChange={v => setP(x => { x.style = v; })} />
        <TInput label={__t("旁白口吻")} value={p.narratorTone} maxLength={120} onChange={v => setP(x => { x.narratorTone = v; })} />
      </div>
      <TInput label={__t("规则 / 写作边界（每行一条）")} value={p.rules.join("\n")} textarea rows={2} onChange={v => setP(x => { x.rules = v.split("\n").map(s => s.trim()).filter(Boolean).slice(0, 8); })} />
      <div className="ws-subcard">
        <div className="ws-subhead">{__t("地点（{0}）", [p.locations.length])}</div>
        {p.locations.map((l, i) => (
          <div className="ws-row-2" key={l.ref}>
            <TInput label={__t("地点名称")} value={l.name} maxLength={40} onChange={v => setP(x => { const item = x.locations[i]; if (item) item.name = v; })} />
            <TInput label={__t("公开描述")} value={l.description} maxLength={200} onChange={v => setP(x => { const item = x.locations[i]; if (item) item.description = v; })} />
          </div>
        ))}
      </div>
      <div className="ws-subcard">
        <div className="ws-subhead">{__t("公开设定（{0}）", [p.starterLore.length])}</div>
        {p.starterLore.map((lo, i) => (
          <div className="ws-row-2" key={lo.ref}>
            <TInput label={__t("设定标题")} value={lo.title} maxLength={60} onChange={v => setP(x => { const item = x.starterLore[i]; if (item) item.title = v; })} />
            <TInput label={__t("设定内容")} value={lo.content} maxLength={400} textarea rows={2} onChange={v => setP(x => { const item = x.starterLore[i]; if (item) item.content = v; })} />
          </div>
        ))}
      </div>
      <div className="ws-subcard">
        <div className="ws-subhead">{__t("公开事实（{0} · 所有人物初始已知）", [p.starterFacts.length])}</div>
        {p.starterFacts.map((f, i) => (
          <TInput key={f.ref} label={__t("公开事实")} value={f.content} maxLength={200} onChange={v => setP(x => { const item = x.starterFacts[i]; if (item) item.content = v; })} />
        ))}
      </div>
    </section>
  );
}

function CastEditor({ draft, mutate }: SecProps) {
  const p = draft.public;
  const setCast = (fn: (c: WorkshopCastDraft, i: number) => void, i: number) => mutate(d => { const c = d.public.cast[i]; if (c) fn(c, i); });
  return (
    <section className="ws-card">
      <div className="ws-card-head"><h2>{__t("人物候选")}</h2><span className="ws-badge">{__t("只有「可扮演」人物能被选为我的角色")}</span></div>
      <div className="ws-cast-grid">
        {p.cast.map((c, i) => (
          <div className={"ws-cast-card" + (c.playable ? " playable" : "")} key={c.ref}>
            <div className="ws-cast-head">
              <strong>{c.name || c.ref}</strong>
              <span className={"ws-badge " + (c.playable ? "gold" : "plain")}>{c.playable ? __t("可扮演") : __t("NPC · 不可扮演")}</span>
              <span className="ws-badge plain">{__t(c.tier === "lead" ? "主演" : c.tier === "recurring" ? "常驻" : c.tier === "arc" ? "章节人物" : "场次人物")}</span>
            </div>
            <div className="ws-grid2">
              <TInput label={__t("姓名")} value={c.name} maxLength={20} onChange={v => setCast(x => { x.name = v; }, i)} />
              <TInput label={__t("身份")} value={c.role} maxLength={60} onChange={v => setCast(x => { x.role = v; }, i)} />
            </div>
            <TInput label={__t("公开简介")} value={c.publicBio} maxLength={200} textarea rows={2} onChange={v => setCast(x => { x.publicBio = v; }, i)} />
            <div className="ws-grid2">
              <TInput label={__t("性格")} value={c.personality} maxLength={120} onChange={v => setCast(x => { x.personality = v; }, i)} />
              <TInput label={__t("说话风格")} value={c.speechStyle} maxLength={120} onChange={v => setCast(x => { x.speechStyle = v; }, i)} />
            </div>
            <div className="ws-grid3">
              <label className="ws-field"><span>{__t("层级")}</span><select value={c.tier} onChange={(e) => setCast(x => { x.tier = e.target.value as WorkshopCastDraft["tier"]; }, i)}>{TIER_OPTIONS.map(t => <option key={t} value={t}>{__t(t === "lead" ? "主演" : t === "recurring" ? "常驻" : "章节人物")}</option>)}</select></label>
              <label className="ws-field"><span>{__t("初始位置")}</span><select value={c.initialLocationRef} onChange={(e) => setCast(x => { x.initialLocationRef = e.target.value; }, i)}>{p.locations.map(l => <option key={l.ref} value={l.ref}>{l.name}</option>)}</select></label>
              <TInput label={__t("初始情绪")} value={c.mood} maxLength={40} onChange={v => setCast(x => { x.mood = v; }, i)} />
            </div>
            <div className="ws-grid2">
              <TInput label={__t("初始目标（逗号分隔）")} value={c.goals.join("，")} onChange={v => setCast(x => { x.goals = v.split(/[,，]/).map(s => s.trim()).filter(Boolean).slice(0, 5); }, i)} />
              <TInput label={__t("携带物（逗号分隔）")} value={c.inventory.join("，")} onChange={v => setCast(x => { x.inventory = v.split(/[,，]/).map(s => s.trim()).filter(Boolean).slice(0, 6); }, i)} />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function SceneEditor({ draft, mutate }: SecProps) {
  const p = draft.public; const s = p.openingScene;
  const setS = (fn: (s: WorkshopPublicDraft["openingScene"]) => void) => mutate(d => fn(d.public.openingScene));
  return (
    <section className="ws-card">
      <div className="ws-card-head"><h2>{__t("第一场")}</h2><span className="ws-badge">{__t("第一章 · 第一场")}</span></div>
      <div className="ws-grid2">
        <TInput label={__t("场名")} value={s.title} maxLength={40} onChange={v => setS(x => { x.title = v; })} />
        <label className="ws-field"><span>{__t("地点")}</span><select value={s.locationRef} onChange={(e) => setS(x => { x.locationRef = e.target.value; })}>{p.locations.map(l => <option key={l.ref} value={l.ref}>{l.name}</option>)}</select></label>
      </div>
      <div className="ws-grid3">
        <TInput label={__t("时间")} value={s.time} maxLength={60} onChange={v => setS(x => { x.time = v; })} />
        <TInput label={__t("氛围")} value={s.mood} maxLength={60} onChange={v => setS(x => { x.mood = v; })} />
        <TInput label={__t("群像（逗号分隔）")} value={s.ensemble.join("，")} onChange={v => setS(x => { x.ensemble = v.split(/[,，]/).map(t => t.trim()).filter(Boolean).slice(0, 6); })} />
      </div>
      <TInput label={__t("本场目的")} value={s.goal} maxLength={200} onChange={v => setS(x => { x.goal = v; })} />
      <div className="ws-grid2">
        <TInput label={__t("进入条件")} value={s.entryCondition} maxLength={200} onChange={v => setS(x => { x.entryCondition = v; })} />
        <TInput label={__t("退出条件")} value={s.exitCondition} maxLength={200} onChange={v => setS(x => { x.exitCondition = v; })} />
      </div>
      <RefChips label={__t("初始在场人物")} cast={p.cast} value={s.onstageRefs} onChange={next => setS(x => { x.onstageRefs = next; })} />
    </section>
  );
}

function HiddenEditor({ draft, mutate, toggleLock }: SecProps & { toggleLock: (path: string) => void }) {
  // 默认折叠：展开隐藏真相会剧透，需二次确认；收起无需确认。
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const p = draft.public; const h = draft.hidden;
  const cast = p.cast;
  return (
    <section className="ws-card ws-card-hidden">
      <div className="ws-card-head">
        <h2>{__t("隐藏真相")}</h2>
        <span className="ws-badge danger">{__t("PRIVATE · 仅作者与导演视角可见")}</span>
        <button className="btn sm ghost" type="button" aria-expanded={open} aria-controls="ws-hidden-panel" onClick={() => { if (open) setOpen(false); else setConfirmOpen(true); }}>{open ? __t("收起隐藏真相") : __t("展开隐藏真相")}</button>
      </div>
      <p className="ws-hint">{__t("隐藏事实 / 线索备注 / 人物秘密 / 揭晓节奏不会进入公开引子与首页；我的视角只显示线索标题与公开钩子。当前阶段不防技术型读取（快照与开发者工具仍全量）。")}</p>
      {!open ? <p className="ws-hint">{__t("默认折叠以防剧透；展开前会再次确认。")}</p> : null}
      {confirmOpen ? (
        <div className="ws-overlay" role="dialog" aria-modal="true" aria-label={__t("展开隐藏真相确认")}>
          <div className="ws-modal">
            <h2>{__t("隐藏真相包含剧透")}</h2>
            <p className="ws-hint">{__t("展开后将显示隐藏事实、线索真相、人物秘密与揭晓节奏；如果你正在以「我的视角」游玩，请确认你想提前看到答案。")}</p>
            <div className="ws-actions">
              <button className="btn ghost" type="button" onClick={() => setConfirmOpen(false)}>{__t("取消")}</button>
              <button className="btn primary" type="button" onClick={() => { setConfirmOpen(false); setOpen(true); }}>{__t("确认展开")}</button>
            </div>
          </div>
        </div>
      ) : null}
      {open ? (
        <div id="ws-hidden-panel">
          <div className="ws-subcard">
            <div className="ws-subhead">{__t("隐藏事实（{0}）", [h.facts.length])}</div>
            {h.facts.map((f, i) => (
              <div className="ws-hidden-item" key={f.ref}>
                <TInput label={__t("隐藏事实内容")} value={f.content} maxLength={300} textarea rows={2} onChange={v => mutate(d => { const item = d.hidden.facts[i]; if (item) item.content = v; })} />
                <div className="ws-inline"><span className="ws-chips-label">{__t("谁知道")}</span><RefChips label={__t("隐藏事实知情者")} cast={cast} value={f.knownByRefs} onChange={next => mutate(d => { const item = d.hidden.facts[i]; if (item) item.knownByRefs = next; })} /></div>
                <button className="btn sm ghost" type="button" onClick={() => toggleLock("hidden.facts." + i)}>{__t("锁定此项")}</button>
              </div>
            ))}
          </div>
          <div className="ws-subcard">
            <div className="ws-subhead">{__t("线索真相（{0}）", [h.threads.length])}</div>
            {h.threads.map((t, i) => (
              <div className="ws-hidden-item" key={t.ref}>
                <div className="ws-grid2">
                  <TInput label={__t("线索标题")} value={t.title} maxLength={60} onChange={v => mutate(d => { const item = d.hidden.threads[i]; if (item) item.title = v; })} />
                  <label className="ws-field"><span>{__t("状态")}</span><select value={t.status} onChange={(e) => mutate(d => { const item = d.hidden.threads[i]; if (item) item.status = e.target.value as typeof t.status; })}>{THREAD_STATUS.map(s => <option key={s} value={s}>{__t(s === "open" ? "未结" : s === "advanced" ? "推进" : s === "resolved" ? "已解决" : "搁置")}</option>)}</select></label>
                </div>
                <TInput label={__t("真相备注（我的视角隐藏）")} value={t.note} maxLength={300} textarea rows={2} onChange={v => mutate(d => { const item = d.hidden.threads[i]; if (item) item.note = v; })} />
                <RefChips label={__t("关联人物")} cast={cast} value={t.relatedRefs} onChange={next => mutate(d => { const item = d.hidden.threads[i]; if (item) item.relatedRefs = next; })} />
                <button className="btn sm ghost" type="button" onClick={() => toggleLock("hidden.threads." + i)}>{__t("锁定此项")}</button>
              </div>
            ))}
          </div>
          <div className="ws-subcard">
            <div className="ws-subhead">{__t("人物秘密（{0}）", [h.secrets.length])}</div>
            {h.secrets.map((s, i) => (
              <div className="ws-hidden-item" key={s.ref}>
                <label className="ws-field"><span>{__t("秘密关于谁")}</span><select value={s.subjectRef} onChange={(e) => mutate(d => { const item = d.hidden.secrets[i]; if (item) item.subjectRef = e.target.value; })}>{cast.map(c => <option key={c.ref} value={c.ref}>{c.name}</option>)}</select></label>
                <TInput label={__t("秘密内容")} value={s.text} maxLength={300} textarea rows={2} onChange={v => mutate(d => { const item = d.hidden.secrets[i]; if (item) item.text = v; })} />
                <RefChips label={__t("谁知道（不得含可扮演人物）")} cast={cast} value={s.knownByRefs} onChange={next => mutate(d => { const item = d.hidden.secrets[i]; if (item) item.knownByRefs = next; })} />
                <button className="btn sm ghost" type="button" onClick={() => toggleLock("hidden.secrets." + i)}>{__t("锁定此项")}</button>
              </div>
            ))}
          </div>
          <div className="ws-subcard">
            <div className="ws-subhead">{__t("揭晓节奏（{0}）", [h.revealPlan.length])}</div>
            {h.revealPlan.map((r, i) => (
              <div className="ws-grid3" key={i}>
                <label className="ws-field"><span>{__t("阶段")}</span><select value={r.stage} onChange={(e) => mutate(d => { const item = d.hidden.revealPlan[i]; if (item) item.stage = e.target.value; })}>{REVEAL_STAGES.map(s => <option key={s} value={s}>{__t(s === "hook" ? "钩子" : s === "mid" ? "中段" : "反转")}</option>)}</select></label>
                <TInput label={__t("节奏内容")} value={r.text} maxLength={200} onChange={v => mutate(d => { const item = d.hidden.revealPlan[i]; if (item) item.text = v; })} />
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function ErrorList({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="ws-alert error" role="alert">
      <strong>{title}</strong>
      <ul>{items.slice(0, 8).map((m, i) => <li key={i}>{m}</li>)}</ul>
    </div>
  );
}

interface WorkshopProps {
  onExit: () => void;
  onEnterScript: (scriptId: string) => void;
  onCreateDemo: () => void;
  onCreateBlank: () => void;
  theme: "night" | "paper";
  onToggleTheme: () => void;
  lang: Lang;
  onToggleLang: () => void;
}

export function Workshop({ onExit, onEnterScript, onCreateDemo, onCreateBlank, theme, onToggleTheme, lang, onToggleLang }: WorkshopProps) {
  const api = useApi();
  const [step, setStep] = useState(1);
  const [seed, setSeed] = useState<WorkshopSeed>(() => emptySeed());
  const [modelChoice, setModelChoice] = useState<string>(() => { try { return localStorage.getItem(MODEL_STORAGE_KEY) || ""; } catch { return ""; } });
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [personaName, setPersonaName] = useState("");
  const [customGenres, setCustomGenres] = useState<string[]>(() => loadCustomOptions(CUSTOM_GENRES_KEY));
  const [customTones, setCustomTones] = useState<string[]>(() => loadCustomOptions(CUSTOM_TONES_KEY));
  const [draft, setDraft] = useState<WorkshopDraft | null>(null);
  const [baseline, setBaseline] = useState<WorkshopDraft | null>(null);
  const [previous, setPrevious] = useState<SavedVersion[]>([]);
  const [myCharacterRef, setMyCharacterRef] = useState("");
  const [mode, setMode] = useState<"immersive" | "director">("director");
  const [savedList, setSavedList] = useState<SavedEntry[]>(() => loadSaved());
  const [drawing, setDrawing] = useState<{ phase: string } | null>(null);
  const [drawingHidden, setDrawingHidden] = useState(false);
  const drawAbortRef = useRef<AbortController | null>(null);
  const [redrawing, setRedrawing] = useState<WorkshopSection | null>(null);
  const [redrawDirection, setRedrawDirection] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [errorText, setErrorText] = useState("");
  const [notice, setNotice] = useState("");
  const [lockedExtra, setLockedExtra] = useState<string[]>([]);
  const [validation, setValidation] = useState<WorkshopValidationResult | null>(null);
  const [validating, setValidating] = useState(false);
  const [validateError, setValidateError] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState("");
  const [created, setCreated] = useState<WorkshopPublishResult | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);

  const myChar = useMemo(() => draft ? draft.public.cast.find(c => c.ref === myCharacterRef) || null : null, [draft, myCharacterRef]);
  const playables = useMemo(() => draft ? draft.public.cast.filter(c => c.playable) : [], [draft]);
  const effectiveMode: "immersive" | "director" = myCharacterRef ? mode : "director";
  const locks = useMemo(() => (draft && baseline ? computeLocks(draft, baseline) : []), [draft, baseline]);

  const mutate: Mutate = (fn) => {
    setDraft(prev => { if (!prev) return prev; const next = clone(prev); fn(next); return next; });
    setNotice("");
  };

  // 本地草稿防抖保存（≤1 次 / 500ms）；发布成功后清除。
  useEffect(() => {
    if (!draft || !baseline || step >= 5) return;
    const timer = setTimeout(() => {
      const entry: SavedEntry = { draft, baseline, previous, myCharacterRef, mode: effectiveMode, updatedAt: new Date().toISOString() };
      setSavedList(prev => { const next = [entry, ...prev.filter(x => x.draft.draftId !== entry.draft.draftId)].slice(0, MAX_SAVED); writeSaved(next); return next; });
    }, 500);
    return () => clearTimeout(timer);
  }, [draft, baseline, previous, myCharacterRef, mode, effectiveMode, step]);

  // 第 4 步实时校验（防抖 350ms；不写库）。
  useEffect(() => {
    if (step !== 4 || !draft) { setValidation(null); setValidateError(""); return; }
    let alive = true; const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setValidating(true); setValidateError("");
      workshopValidate(draft, myCharacterRef || null, effectiveMode, { signal: ctrl.signal })
        .then(r => { if (alive) { setValidation(r); setValidating(false); } })
        .catch((e: unknown) => { if (alive && !isAbortError(e)) { setValidateError((e as Error).message); setValidating(false); } });
    }, 350);
    return () => { alive = false; clearTimeout(timer); ctrl.abort(); };
  }, [step, draft, myCharacterRef, effectiveMode]);

  // 离开前卸载时中止在途抽卡
  useEffect(() => () => { try { drawAbortRef.current?.abort(); } catch { /* ignore */ } }, []);
  // 读取当前模型设置：作为生成模型输入框的建议列表（不发起真实模型请求）；读取用户档案名字用于 {{USER}} 占位符提示。
  useEffect(() => {
    let alive = true;
    api.getSettings().then(s => { if (!alive) return; const opts = [s.summaryModel, s.stageModel, s.scribeModel].filter((x): x is string => !!x && !!x.trim()); setModelOptions([...new Set(opts)]); }).catch(() => { /* ignore */ });
    api.getPersona().then(p => { if (alive) setPersonaName((p.name || "").trim()); }).catch(() => { /* ignore */ });
    return () => { alive = false; };
  }, [api]);
  function changeModel(v: string) { setModelChoice(v); try { if (v.trim()) localStorage.setItem(MODEL_STORAGE_KEY, v.trim()); else localStorage.removeItem(MODEL_STORAGE_KEY); } catch { /* ignore */ } }
  const chosenModel = modelChoice.trim() || undefined;
  const defaultModel = modelOptions[0] || "";

  function updateSeed(fn: (s: WorkshopSeed) => void) {
    setSeed(prev => { const next = clone(prev); fn(next); return next; });
  }
  function addCustomGenre(raw: string) {
    const v = raw.trim().slice(0, 30); if (!v) return;
    if (GENRES.includes(v) || customGenres.includes(v)) {
      const already = seed.genres.includes(v);
      if (already) return;
      if (seed.genres.length >= 2) { setNotice(__t("题材最多选 2 个；自定义题材已添加到可选列表。")); return; }
      updateSeed(s => { if (!s.genres.includes(v) && s.genres.length < 2) s.genres.push(v); });
      return;
    }
    if (customGenres.length >= MAX_CUSTOM_OPTIONS) { setNotice(__t("自定义题材已达上限（{0} 个）。", [MAX_CUSTOM_OPTIONS])); return; }
    const next = [...customGenres, v];
    setCustomGenres(next); saveCustomOptions(CUSTOM_GENRES_KEY, next);
    if (seed.genres.length < 2) updateSeed(s => { if (!s.genres.includes(v) && s.genres.length < 2) s.genres.push(v); });
    else setNotice(__t("题材最多选 2 个；自定义题材已添加到可选列表。"));
  }
  function deleteCustomGenre(v: string) {
    const next = customGenres.filter(x => x !== v);
    setCustomGenres(next); saveCustomOptions(CUSTOM_GENRES_KEY, next);
    updateSeed(s => { s.genres = s.genres.filter(x => x !== v); });
  }
  function addCustomTone(raw: string) {
    const v = raw.trim().slice(0, 30); if (!v) return;
    if (!TONES.includes(v) && !customTones.includes(v)) {
      if (customTones.length >= MAX_CUSTOM_OPTIONS) { setNotice(__t("自定义基调已达上限（{0} 个）。", [MAX_CUSTOM_OPTIONS])); return; }
      const next = [...customTones, v];
      setCustomTones(next); saveCustomOptions(CUSTOM_TONES_KEY, next);
    }
    updateSeed(s => { s.tones = [v]; });
  }
  function deleteCustomTone(v: string) {
    const next = customTones.filter(x => x !== v);
    setCustomTones(next); saveCustomOptions(CUSTOM_TONES_KEY, next);
    updateSeed(s => { s.tones = s.tones.filter(x => x !== v); });
  }
  function randomIdea() {
    const idea = RANDOM_IDEAS[Math.floor(Math.random() * RANDOM_IDEAS.length)] || "";
    const g = GENRES[Math.floor(Math.random() * GENRES.length)] || "";
    const t = TONES[Math.floor(Math.random() * TONES.length)] || "";
    const langNext: "zh" | "en" = seed.language;
    setSeed({ idea, genres: [g], tones: [t], length: "one_chapter_one_scene", rating: seed.rating, language: langNext });
  }
  function resetDraftForUser(d: WorkshopDraft) {
    const first = d.public.cast.find(c => c.playable) || null;
    setMyCharacterRef(first ? first.ref : "");
    setMode(first ? "immersive" : "director");
  }
  async function doDraw() {
    if (drawing) return;
    const ctrl = new AbortController(); drawAbortRef.current = ctrl;
    setDrawing({ phase: "understand" }); setDrawingHidden(false); setErrorText(""); setNotice("");
    try {
      const r = await workshopDrawStream(seed, (phase) => setDrawing({ phase }), { signal: ctrl.signal, model: chosenModel });
      setDraft(r.draft); setBaseline(clone(r.draft)); setPrevious([]); setWarnings(r.warnings || []);
      resetDraftForUser(r.draft);
      setStep(2); setDrawing(null); setDrawingHidden(false);
      setNotice(__t("已抽出一张故事种子卡，可编辑或重抽；确认前不会写入剧本库。"));
    } catch (e) {
      setDrawing(null); setDrawingHidden(false);
      if (isAbortError(e)) { setNotice(__t("已取消抽卡，输入已保留。")); return; }
      setErrorText(__t("抽卡失败：") + (e as Error).message);
    } finally { drawAbortRef.current = null; }
  }
  function cancelDraw() { try { drawAbortRef.current?.abort(); } catch { /* ignore */ } setDrawing(null); setDrawingHidden(false); }
  function continueInBackground() { setDrawingHidden(true); }
  async function doRedraw(section: WorkshopSection) {
    if (!draft || !baseline || redrawing) return;
    if (section === "all") {
      const ok = window.confirm(__t("重抽整张故事卡？当前版本会保存为上一版，已编辑的字段会保留。"));
      if (!ok) return;
    }
    const prevDraft = clone(draft); const prevBaseline = clone(baseline);
    const useLocks = Array.from(new Set([...computeLocks(draft, baseline), ...lockedExtra]));
    setRedrawing(section); setErrorText(""); setNotice("");
    try {
      const r = await workshopRedraw(draft, section, useLocks, { model: chosenModel, direction: redrawDirection.trim() || undefined });
      const nb = clone(r.draft);
      for (const p of useLocks) { const v = getPath(baseline, p); if (v !== undefined) setPath(nb, p, clone(v)); }
      setPrevious(prev => [{ draft: prevDraft, baseline: prevBaseline }, ...prev].slice(0, MAX_PREVIOUS));
      setDraft(r.draft); setBaseline(nb); setWarnings(r.warnings || []); setLockedExtra([]);
      setNotice(__t("已重抽：{0}（保留已编辑字段 {1} 处）", [__t(SECTION_LABEL[section]), useLocks.length]));
      if (myCharacterRef && !r.draft.public.cast.some(c => c.ref === myCharacterRef && c.playable)) { setMyCharacterRef(""); setMode("director"); }
    } catch (e) { setErrorText(__t("重抽失败：") + (e as Error).message); }
    finally { setRedrawing(null); }
  }
  function restorePrevious() {
    const v = previous[0]; if (!v || !draft) return;
    setPrevious(prev => prev.slice(1));
    setDraft(clone(v.draft)); setBaseline(clone(v.baseline)); setLockedExtra([]);
    setNotice(__t("已恢复上一版。"));
  }
  function toggleLock(path: string) {
    setLockedExtra(prev => prev.includes(path) ? prev.filter(x => x !== path) : [...prev, path]);
    setNotice(locks.includes(path) || lockedExtra.includes(path) ? "" : __t("已锁定此项（重抽时保留）"));
  }
  function restoreSaved(entry: SavedEntry) {
    setDraft(clone(entry.draft)); setBaseline(clone(entry.baseline)); setPrevious(entry.previous ? clone(entry.previous) : []);
    setMyCharacterRef(entry.myCharacterRef || ""); setMode(entry.mode === "immersive" ? "immersive" : "director");
    setWarnings([]); setErrorText(""); setNotice(""); setStep(2);
  }
  function deleteSaved(draftId: string) {
    const next = savedList.filter(x => x.draft.draftId !== draftId); writeSaved(next); setSavedList(next);
  }
  function dropCurrentDraft() {
    if (!draft) return;
    const next = savedList.filter(x => x.draft.draftId !== draft.draftId); writeSaved(next); setSavedList(next);
    setDraft(null); setBaseline(null); setPrevious([]); setMyCharacterRef(""); setMode("director"); setStep(1); setWarnings([]); setErrorText(""); setNotice(__t("已丢弃本地草稿。"));
  }
  function requestLeave() {
    if (draft && step < 5) { setLeaveOpen(true); return; }
    onExit();
  }
  function saveAndLeave() {
    if (draft && baseline) {
      const entry: SavedEntry = { draft, baseline, previous, myCharacterRef, mode: effectiveMode, updatedAt: new Date().toISOString() };
      const next = [entry, ...savedList.filter(x => x.draft.draftId !== entry.draft.draftId)].slice(0, MAX_SAVED);
      writeSaved(next); setSavedList(next);
    }
    setLeaveOpen(false); onExit();
  }
  function chooseCharacter(ref: string) {
    setMyCharacterRef(ref); setMode(ref ? "immersive" : "director");
  }
  function goStep(n: number) {
    if (redrawing) return;
    if (n >= 2 && n <= 4 && !draft) return;
    if (n === 5 && !created) return;
    setStep(n); setErrorText(""); setNotice("");
  }
  async function doPublish() {
    if (!draft || publishing) return;
    setPublishing(true); setPublishError("");
    try {
      const r = await workshopPublish(draft, myCharacterRef || null, effectiveMode, { model: chosenModel });
      const next = savedList.filter(x => x.draft.draftId !== draft.draftId); writeSaved(next); setSavedList(next);
      setCreated(r); setConfirmOpen(false); setStep(5); setNotice("");
    } catch (e) { setPublishError((e as Error).message); }
    finally { setPublishing(false); }
  }

  const checks: WorkshopChecks | null = validation ? validation.checks : null;
  const checkRows: { key: keyof WorkshopChecks; label: string }[] = [
    { key: "isolation", label: __t("公开引子与隐藏真相隔离（0 处重叠）") },
    { key: "references", label: __t("人物 / 地点 / 线索引用合法") },
    { key: "scene", label: __t("第一场存在且我的角色初始在场") },
    { key: "cast", label: __t("我的角色与初始视角有效（只有可扮演人物能被选）") },
    { key: "knowledge", label: __t("初始知识边界正确（玩家初始 knows 不含隐藏事实）") },
  ];
  const effectivePhaseIdx = drawing ? (drawing.phase === "understand" ? 0 : drawing.phase === "premise" ? 1 : drawing.phase === "cast" || drawing.phase === "scene" ? 2 : 3) : 0;
  const phaseLabels = [__t("读灵感种子"), __t("写公开引子与人物公开简介"), __t("搭第一场"), __t("分离隐藏真相")];
  const phaseDescs = [
    __t("理解你的题材、基调、分级与输出语言。"),
    __t("写标题、一句话前提、公开介绍、文风与 3–5 位人物的公开简介。"),
    __t("安排第一场的地点、时间、氛围、目的与初始在场人物。"),
    __t("生成隐藏事实、线索真相、人物秘密与揭晓节奏，并校验不泄露到公开引子。"),
  ];
  const phaseActivity = !drawing ? "" : drawing.phase === "understand" ? __t("正在整理你的灵感种子…")
    : drawing.phase === "premise" ? __t("正在生成公开引子与人物公开简介（第 1 次调用）…")
      : drawing.phase === "truth" ? __t("正在分离隐藏真相（第 2 次调用）…")
        : drawing.phase === "validate" ? __t("正在校验公开引子与隐藏真相的隔离与引用，必要时自动重试一次…")
          : __t("正在收尾整理草案…");
  const phaseStateLabel = (i: number) => i < effectivePhaseIdx ? __t("已完成") : i === effectivePhaseIdx ? __t("进行中") : __t("等待中");
  const stepLabels = [__t("灵感种子"), __t("抽卡结果"), __t("我的角色"), __t("草案预览"), __t("进入第一场")];

  return (
    <div className="ws-root">
      <header className="ws-topbar">
        <div className="ws-brand">
          <span className="brand-mark" aria-hidden="true">{__t("幕")}</span>
          <div>
            <div className="ws-title">{__t("AI 剧本工坊")}</div>
            <div className="ws-crumb">{__t("剧本库 / 工坊 / AI 剧本工坊")}</div>
          </div>
        </div>
        <div className="ws-top-actions">
          <span className="ws-badge gold">{__t("AI 生成 · 可编辑")}</span>
          <button className="iconbtn" type="button" aria-label={__t("切换界面语言")} title={__t("切换界面语言")} onClick={onToggleLang}>{lang === "zh" ? "EN" : "中"}</button>
          <button className="iconbtn" type="button" aria-label={theme === "night" ? __t("切换到纸页主题") : __t("切换到夜幕主题")} title={theme === "night" ? __t("切换到纸页主题") : __t("切换到夜幕主题")} onClick={onToggleTheme}>{theme === "night" ? __t("纸") : __t("夜")}</button>
          <button className="btn sm ghost" type="button" onClick={requestLeave}>{__t("← 返回剧本库")}</button>
        </div>
      </header>

      <nav className="ws-steps" aria-label={__t("工坊步骤")}>
        {stepLabels.map((label, i) => {
          const n = i + 1; const active = step === n; const done = step > n;
          const disabled = (n >= 2 && n <= 4 && !draft) || (n === 5 && !created);
          return <button key={n} type="button" className={"ws-step" + (active ? " on" : "") + (done ? " done" : "")} aria-current={active ? "step" : undefined} disabled={disabled || !!redrawing} onClick={() => goStep(n)}><span className="ws-step-no">{done ? "✓" : String(n).padStart(2, "0")}</span><span>{label}</span></button>;
        })}
      </nav>

      <main className="ws-main">
        {notice ? <div className="ws-alert info" role="status">{notice}</div> : null}
        {errorText ? <div className="ws-alert error" role="alert">{errorText}</div> : null}
        {warnings.length ? <div className="ws-alert warn" role="status"><strong>{__t("提示（不阻断发布）")}</strong><ul>{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div> : null}

        {step === 1 ? (
          <div className="ws-grid-layout">
            <section className="ws-card">
              <h1 className="ws-h1">{__t("不用先写完整设定，先告诉我你想看一个怎样的故事。")}</h1>
              <p className="ws-hint">{__t("从一个念头出发，AI 抽出一张可编辑的故事种子卡；确认之后才创建剧本并进入第一场。")}</p>
              <TInput label={__t("一个念头（选填）")} value={seed.idea} maxLength={500} textarea rows={3} placeholder={__t("例如：海港悬疑 + 民国奇谭")} onChange={v => updateSeed(s => { s.idea = v; })} />
              <p className="ws-hint">{personaName ? __t("提示：在念头里写 {{USER}} 会使用用户档案中的名字「{0}」创建一个可扮演角色。", [personaName]) : __t("提示：在念头里写 {{USER}} 会使用用户档案中的名字创建一个可扮演角色（尚未在用户档案填写名字）。")}</p>
              <Chips label={__t("题材（最多 2 个，可不选）")} options={GENRES} custom={customGenres} value={seed.genres} onChange={next => updateSeed(s => { s.genres = next.slice(0, 2); })} onAdd={addCustomGenre} onDelete={deleteCustomGenre} addPlaceholder={__t("自定义题材")} />
              <Chips label={__t("基调（最多 1 个）")} options={TONES} custom={customTones} value={seed.tones} onChange={next => updateSeed(s => { s.tones = next.slice(-1); })} allowNone={false} onAdd={addCustomTone} onDelete={deleteCustomTone} addPlaceholder={__t("自定义基调")} />
              <div className="ws-chips" role="group" aria-label={__t("篇幅")}>
                <div className="ws-chips-label">{__t("篇幅")}</div>
                <div className="ws-chip-row">
                  <button type="button" className="ws-chip on" aria-pressed="true">{__t("一章一场 · 轻量（MVP）")}</button>
                  <button type="button" className="ws-chip" disabled>{__t("两章 · 完整弧光（规划中）")}</button>
                </div>
              </div>
              <div className="ws-grid2">
                <div className="ws-chips" role="group" aria-label={__t("内容分级")}>
                  <div className="ws-chips-label">{__t("内容分级")}</div>
                  <div className="ws-chip-row">
                    <button type="button" className={"ws-chip" + (seed.rating === "all" ? " on" : "")} aria-pressed={seed.rating === "all"} onClick={() => updateSeed(s => { s.rating = "all"; })}>{__t("全年龄")}</button>
                    <button type="button" className={"ws-chip" + (seed.rating === "teen" ? " on" : "")} aria-pressed={seed.rating === "teen"} onClick={() => updateSeed(s => { s.rating = "teen"; })}>{__t("青春向")}</button>
                  </div>
                </div>
                <div className="ws-chips" role="group" aria-label={__t("AI 输出语言")}>
                  <div className="ws-chips-label">{__t("AI 输出语言（独立于界面语言）")}</div>
                  <div className="ws-chip-row">
                    <button type="button" className={"ws-chip" + (seed.language === "zh" ? " on" : "")} aria-pressed={seed.language === "zh"} onClick={() => updateSeed(s => { s.language = "zh"; })}>{__t("简体中文")}</button>
                    <button type="button" className={"ws-chip" + (seed.language === "en" ? " on" : "")} aria-pressed={seed.language === "en"} onClick={() => updateSeed(s => { s.language = "en"; })}>{__t("English")}</button>
                  </div>
                </div>
              </div>
              <div className="ws-field">
                <label className="ws-field"><span>{__t("生成模型（可选）")}</span>
                  <input list="ws-model-options" value={modelChoice} maxLength={200} placeholder={defaultModel ? __t("留空使用摘要档位模型（{0}）", [defaultModel]) : __t("留空使用摘要档位模型")} aria-label={__t("生成模型（可选）")} onChange={(e) => changeModel(e.target.value)} />
                </label>
                <datalist id="ws-model-options">{modelOptions.map(m => <option key={m} value={m} />)}</datalist>
                <span className="ws-hint">{__t("抽卡与重抽都会使用这个模型；留空沿用模型设置里的摘要档位模型。只影响本次工坊调用。")}</span>
              </div>
              <div className="ws-actions">
                <button className="btn primary" type="button" disabled={!!drawing} onClick={() => void doDraw()}>{__t("抽一张故事卡")}</button>
                <button className="btn sm" type="button" onClick={randomIdea}>{__t("换一个随机点子")}</button>
                <button className="btn sm ghost" type="button" onClick={onCreateDemo}>{__t("从演示剧本开始")}</button>
                <button className="btn sm ghost" type="button" onClick={onCreateBlank}>{__t("空白新建")}</button>
              </div>
              <p className="ws-hint">{__t("一般 10–30 秒，约 1–2 次摘要档位模型调用；取消会保留输入。")}</p>
            </section>
            <aside className="ws-side">
              <div className="ws-card">
                <h3>{__t("抽卡会生成什么")}</h3>
                <ul className="ws-list">
                  <li>{__t("公开引子：标题 / 一句话前提 / 公开介绍 / 标签 / 文风 / 规则")}</li>
                  <li>{__t("人物候选 3–5 位（公开简介；仅部分可扮演）")}</li>
                  <li>{__t("第一场：地点 / 时间 / 氛围 / 目的 / 在场人物")}</li>
                  <li>{__t("隐藏真相：隐藏事实 / 线索备注 / 人物秘密 / 揭晓节奏")}</li>
                  <li>{__t("隔离校验：隐藏真相不进入公开引子")}</li>
                </ul>
                <p className="ws-hint">{__t("AI 只生成可编辑草案，确认前不写入剧本库，也不动现有剧本。")}</p>
              </div>
              {savedList.length ? (
                <div className="ws-card">
                  <h3>{__t("最近的本地草稿")}</h3>
                  {savedList.map(entry => (
                    <div className="ws-saved-row" key={entry.draft.draftId}>
                      <div>
                        <strong>{entry.draft.public.title || __t("（未命名）")}</strong>
                        <div className="ws-hint">{new Date(entry.updatedAt).toLocaleString()}</div>
                      </div>
                      <div className="ws-inline">
                        <button className="btn sm primary" type="button" onClick={() => restoreSaved(entry)}>{__t("继续上次草稿")}</button>
                        <button className="btn sm ghost" type="button" onClick={() => deleteSaved(entry.draft.draftId)}>{__t("丢弃")}</button>
                      </div>
                    </div>
                  ))}
                  <p className="ws-hint">{__t("草稿只保存在本机浏览器；发布成功后自动清除。")}</p>
                </div>
              ) : null}
              <div className="ws-card">
                <h3>{__t("不想抽卡？")}</h3>
                <p className="ws-hint">{__t("也可以从首页新建空白剧本或演示剧本，或在首页「新建剧本」里选择 AI 剧本工坊。")}</p>
                <button className="btn sm ghost" type="button" onClick={onExit}>{__t("返回剧本库")}</button>
              </div>
            </aside>
          </div>
        ) : null}

        {step === 2 && draft && baseline ? (
          <div>
            <div className="ws-toolbar">
              <div>
                <h1 className="ws-h1">{__t("抽卡结果：可编辑的故事种子卡")}</h1>
                <p className="ws-hint">{__t("修改只存在本地草稿；已修改的字段在重抽时会被保留（改回原文自动解锁）。发布前不写正式库。")}</p>
              </div>
              <div className="ws-actions">
                <button className="btn sm" type="button" disabled={!!redrawing} onClick={() => void doRedraw("public")}>{redrawing === "public" ? __t("重抽中…") : __t("重抽公开引子")}</button>
                <button className="btn sm" type="button" disabled={!!redrawing} onClick={() => void doRedraw("cast")}>{redrawing === "cast" ? __t("重抽中…") : __t("重抽人物")}</button>
                <button className="btn sm" type="button" disabled={!!redrawing} onClick={() => void doRedraw("scene")}>{redrawing === "scene" ? __t("重抽中…") : __t("重抽第一场")}</button>
                <button className="btn sm" type="button" disabled={!!redrawing} onClick={() => void doRedraw("hidden")}>{redrawing === "hidden" ? __t("重抽中…") : __t("重抽隐藏真相")}</button>
                <button className="btn sm ghost" type="button" disabled={!!redrawing} onClick={() => void doRedraw("all")}>{redrawing === "all" ? __t("重抽中…") : __t("重抽整张")}</button>
              </div>
            </div>
            <div className="ws-redraw-bar">
              <label className="ws-field ws-redraw-field">
                <span>{__t("重抽方向（可选）")}</span>
                <input value={redrawDirection} disabled={!!redrawing} maxLength={300} placeholder={__t("告诉模型想在哪方面微调，例如：更克制、少对白、加强悬念…")} aria-label={__t("重抽方向（可选）")} onChange={(e) => setRedrawDirection(e.target.value)} />
              </label>
              <span className="ws-hint">{__t("仅本次重抽使用；不会覆盖上面的隔离与引用规则。")}</span>
              <span className="ws-hint" style={{ flexBasis: "100%" }}>{__t("重抽方向里也可以写 {{USER}}：会替换为用户档案中的名字，并在重抽公开引子 / 人物 / 场次时确保创建一个可扮演角色。")}</span>
            </div>
            {locks.length ? <div className="ws-alert info" role="status">{__t("已编辑字段 {0} 处（重抽时保留）：{1}", [locks.length, locks.slice(0, 8).join("、") + (locks.length > 8 ? "…" : "")])}</div> : null}
            {previous.length ? <div className="ws-inline"><button className="btn sm ghost" type="button" disabled={!!redrawing} onClick={restorePrevious}>{__t("恢复上一版")}</button><span className="ws-hint">{__t("可恢复的上一版：{0} 份", [previous.length])}</span></div> : null}
            <fieldset className="ws-fieldset" disabled={!!redrawing} aria-busy={!!redrawing}>
              <PremiseEditor draft={draft} mutate={mutate} />
              <CastEditor draft={draft} mutate={mutate} />
              <SceneEditor draft={draft} mutate={mutate} />
              <HiddenEditor draft={draft} mutate={mutate} toggleLock={toggleLock} />
            </fieldset>
          </div>
        ) : null}

        {step === 3 && draft ? (
          <div className="ws-grid-layout">
            <section className="ws-card">
              <h1 className="ws-h1">{__t("这次，你想成为谁？")}</h1>
              <p className="ws-hint">{__t("本剧本有 {0} 位可扮演人物 · 也可以不设。只有带「可扮演」标记的角色可选；知情 NPC 不可扮演（防选完即剧透）。", [playables.length])}</p>
              <div className="ws-cast-grid">
                {draft.public.cast.map(c => {
                  const selected = myCharacterRef === c.ref;
                  return (
                    <button key={c.ref} type="button" className={"ws-choice-card" + (selected ? " on" : "")} disabled={!c.playable} aria-pressed={selected} onClick={() => chooseCharacter(c.ref)} title={c.playable ? __t("选择为我的角色") : __t("NPC · 不可扮演")}>
                      <div className="ws-cast-head">
                        <strong>{c.name}</strong>
                        {selected ? <span className="ws-badge gold">{__t("我的角色")}</span> : null}
                        <span className={"ws-badge " + (c.playable ? "gold" : "plain")}>{c.playable ? __t("可扮演") : __t("NPC · 不可扮演")}</span>
                      </div>
                      <div className="ws-hint">{c.role}</div>
                      <p className="ws-choice-bio">{c.publicBio}</p>
                      <div className="ws-hint">{__t("初始位置：{0} · 情绪：{1}", [draft.public.locations.find(l => l.ref === c.initialLocationRef)?.name || c.initialLocationRef || "—", c.mood || "—"])}</div>
                    </button>
                  );
                })}
              </div>
              <div className="ws-actions">
                <button className="btn sm ghost" type="button" onClick={() => chooseCharacter("")}>{__t("不设置我的角色（切为导演视角）")}</button>
                {myCharacterRef ? <button className="btn sm ghost" type="button" onClick={() => chooseCharacter(myCharacterRef)}>{__t("重新选择") + (myChar ? myChar.name : "")}</button> : null}
              </div>
            </section>
            <aside className="ws-side">
              <div className="ws-card">
                <h3>{__t("进入后的默认视角")}</h3>
                <div className="ws-view-badge">{myCharacterRef && effectiveMode === "immersive" ? __t("我的视角 · {0}", [myChar?.name || myCharacterRef]) : __t("导演视角（全知）")}</div>
                <div className="ws-radio-col" role="radiogroup" aria-label={__t("剧本类型")}>
                  <label className={"ws-radio" + (!myCharacterRef ? " disabled" : "")}>
                    <input type="radio" name="ws-mode" checked={effectiveMode === "immersive"} disabled={!myCharacterRef} onChange={() => setMode("immersive")} />
                    <span>{__t("沉浸剧本 · 我的视角（推荐）")}</span>
                  </label>
                  <label className="ws-radio">
                    <input type="radio" name="ws-mode" checked={effectiveMode === "director"} onChange={() => setMode("director")} />
                    <span>{__t("导演剧本 · 导演视角（全知）")}</span>
                  </label>
                </div>
                <p className="ws-hint">{__t("我的视角会隐藏：他人档案与隐藏事实 / 人物秘密 / 线索备注（只显示标题与状态）；提示词也会约束不主动揭露。切导演视角会看到全部隐藏设定。")}</p>
                <p className="ws-hint">{__t("当前阶段不防技术型剧透：快照 / 开发者工具 / 上下文检查器仍为全量；我的视角是体验层软锁。")}</p>
                <p className="ws-hint">{__t("导演剧本也可以保留我的角色，但默认导演视角。")}</p>
              </div>
              <div className="ws-card">
                <h3>{__t("为什么只有可扮演人物可选？")}</h3>
                <p className="ws-hint">{__t("初始 knows 含隐藏事实的角色如果可选，玩家选完就会立刻接触真相；工坊把这些角色标为 NPC，只允许不知情、适合代入的角色作为我的角色。")}</p>
              </div>
            </aside>
          </div>
        ) : null}

        {step === 4 && draft && baseline ? (
          <div className="ws-grid-layout">
            <div className="ws-stack">
              <div>
                <h1 className="ws-h1">{__t("落库前的最后一次检查")}</h1>
                <p className="ws-hint">{__t("全部内容可在这里再次编辑；确认创建前不会写正式库。创建后进入新剧本第一场（0 回合，不自动写回合、不自动开始演出）。")}</p>
              </div>
              <PremiseEditor draft={draft} mutate={mutate} />
              <CastEditor draft={draft} mutate={mutate} />
              <SceneEditor draft={draft} mutate={mutate} />
              <HiddenEditor draft={draft} mutate={mutate} toggleLock={toggleLock} />
            </div>
            <aside className="ws-side ws-side-sticky">
              <div className="ws-card">
                <h3>{__t("创建前检查")}</h3>
                {validating ? <div className="ws-hint" role="status">{__t("校验中…")}</div> : null}
                {validateError ? <div className="ws-alert error" role="alert">{validateError}</div> : null}
                {validation ? (
                  <>
                    <ul className="ws-check-list">
                      {checkRows.map(row => <li key={row.key} className={checks && checks[row.key] ? "ok" : "bad"}><span aria-hidden="true">{checks && checks[row.key] ? "✓" : "✕"}</span><span>{row.label}</span></li>)}
                    </ul>
                    <ErrorList title={__t("校验错误（{0}）", [validation.errors.length])} items={validation.errors} />
                    {validation.warnings.length ? <div className="ws-alert warn"><strong>{__t("提示（不阻断发布）")}</strong><ul>{validation.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div> : null}
                  </>
                ) : null}
                <div className="ws-meta">
                  <div><span>{__t("剧本信息")}</span><strong>{draft.public.title}</strong></div>
                  <div><span>{__t("我的角色")}</span><strong>{myChar ? myChar.name : __t("不设置（导演视角）")}</strong></div>
                  <div><span>{__t("默认视角")}</span><strong>{myCharacterRef && effectiveMode === "immersive" ? __t("我的视角 · {0}", [myChar?.name || ""]) : __t("导演视角（全知）")}</strong></div>
                  <div><span>{__t("剧本类型")}</span><strong>{effectiveMode === "immersive" ? __t("沉浸剧本") : __t("导演剧本")}</strong></div>
                  <div><span>{__t("第一场")}</span><strong>{__t("第一章 · {0}", [draft.public.openingScene.title])}</strong></div>
                  <div><span>{__t("来源")}</span><strong>{__t("AI 工坊（workshop）") + " · " + draft.draftId}</strong></div>
                </div>
                <button className="btn primary" type="button" disabled={publishing || validating || !!redrawing || !validation || !validation.ok} onClick={() => { setPublishError(""); setConfirmOpen(true); }}>{__t("创建剧本并进入第一场")}</button>
                <div className="ws-actions">
                  <button className="btn sm ghost" type="button" onClick={() => { saveAndLeave(); }}>{__t("仅保存为本地草稿")}</button>
                  <button className="btn sm ghost" type="button" onClick={() => goStep(2)}>{__t("返回修改抽卡")}</button>
                </div>
                <p className="ws-hint">{__t("创建后进入新剧本第一场（回合 0），不会自动写回合，也不会自动开始演出。")}</p>
              </div>
              <div className="ws-card">
                <h3>{__t("这次会写入什么")}</h3>
                <ul className="ws-list">
                  <li>{__t("1 本剧本 · 1 章 1 场")}</li>
                  <li>{__t("{0} 位人物 · {1} 个地点 · {2} 条设定", [draft.public.cast.length, draft.public.locations.length, draft.public.starterLore.length])}</li>
                  <li>{__t("{0} 条线索 · {1} 条隐藏事实 · {2} 条公开事实", [draft.hidden.threads.length, draft.hidden.facts.length, draft.public.starterFacts.length])}</li>
                  <li>{__t("公开引子进首页；隐藏真相不进首页与人物公开简介")}</li>
                </ul>
              </div>
            </aside>
          </div>
        ) : null}

        {step === 5 && draft && created ? (
          <div className="ws-done">
            <div className="ws-badge gold">{__t("创建完成")}</div>
            <h1 className="ws-h1">{__t("《{0}》已经准备好开场", [draft.public.title])}</h1>
            <p className="ws-hint">{__t("新剧本已创建，默认进入第一场 · {0}。你可以现在入场，也可以先看看剧本。", [draft.public.openingScene.title])}</p>
            <div className="ws-done-grid">
              <div><span>{__t("我的角色")}</span><strong>{myChar ? myChar.name : __t("未设置")}</strong></div>
              <div><span>{__t("默认视角")}</span><strong>{myCharacterRef && effectiveMode === "immersive" ? __t("我的视角 · {0}", [myChar?.name || ""]) : __t("导演视角（全知）")}</strong></div>
              <div><span>{__t("第一场")}</span><strong>{__t("第一章 · {0}", [draft.public.openingScene.title])}</strong></div>
              <div><span>{__t("当前回合")}</span><strong>{__t("0 · 尚未写回合")}</strong></div>
            </div>
            <div className="ws-card">
              <h3>{__t("尚未发生的事情")}</h3>
              <ul className="ws-list">
                <li>{__t("没有自动写第一回合，也没有自动开始连续演出")}</li>
                <li>{__t("没有替你发消息或替任何角色做决定")}</li>
                <li>{__t("公开引子已放进首页；隐藏真相未进入首页与人物公开简介")}</li>
                <li>{__t("当前阶段不防技术型读取：快照与检查器仍为全量")}</li>
              </ul>
            </div>
            <div className="ws-actions">
              <button className="btn primary" type="button" onClick={() => onEnterScript(created.scriptId)}>{__t("进入第一场")}</button>
              <button className="btn ghost" type="button" onClick={onExit}>{__t("返回剧本库")}</button>
            </div>
            <p className="ws-hint">{__t("来源：AI 工坊（workshop）· {0}", [draft.draftId])}</p>
          </div>
        ) : null}
      </main>

      <footer className="ws-footer">
        <div className="ws-footer-info">
          <span className="ws-badge">{__t("AI 生成 · 可编辑")}</span>
          <span>{__t("第 {0} 步 / 共 5 步", [step])}</span>
          {step < 5 && draft ? <span>{__t("本地草稿 · 自动保存")}</span> : null}
          {step < 5 && !draft ? <span>{__t("尚未抽卡")}</span> : null}
          {step === 5 ? <span>{__t("已创建 · 尚未写回合")}</span> : null}
        </div>
        <div className="ws-footer-actions">
          {step > 1 && step < 5 ? <button className="btn sm ghost" type="button" disabled={!!redrawing} onClick={() => goStep(step - 1)}>{__t("上一步")}</button> : null}
          {step === 2 && draft ? <button className="btn sm ghost" type="button" onClick={() => { if (draft && baseline) { saveAndLeave(); } }}>{__t("保存草稿")}</button> : null}
          {step === 1 ? <button className="btn primary" type="button" disabled={!!drawing} onClick={() => void doDraw()}>{drawing ? __t("正在抽卡…") : __t("抽一张故事卡")}</button> : null}
          {step === 2 ? <button className="btn primary" type="button" disabled={!!redrawing} aria-busy={!!redrawing} onClick={() => goStep(3)}>{redrawing ? __t("重抽中…") : __t("下一步：选择我的角色")}</button> : null}
          {step === 3 ? <button className="btn primary" type="button" disabled={!!redrawing} onClick={() => goStep(4)}>{__t("预览草案")}</button> : null}
          {step === 4 ? <button className="btn primary" type="button" disabled={publishing || validating || !!redrawing || !validation || !validation.ok} onClick={() => { setPublishError(""); setConfirmOpen(true); }}>{__t("创建剧本并进入第一场")}</button> : null}
        </div>
      </footer>

      {drawing && !drawingHidden ? (
        <div className="ws-overlay" role="dialog" aria-modal="true" aria-label={__t("正在抽卡")}>
          <div className="ws-modal ws-draw-modal">
            <div className="ws-eyebrow">{__t("SEED CARD · DRAFTING")}</div>
            <h2>{__t("正在为你抽一张故事种子卡…")}</h2>
            <p className="ws-hint">{__t("一般 10–30 秒，约 1–2 次摘要档位模型调用。可以取消并保留输入。")}</p>
            <p className="ws-draw-activity" role="status" aria-live="polite">{phaseActivity}</p>
            <ol className="ws-draw-phases">
              {phaseLabels.map((label, i) => (
                <li key={label} className={i < effectivePhaseIdx ? "done" : i === effectivePhaseIdx ? "on" : ""}>
                  <span className="ws-draw-step-no" aria-hidden="true">{i < effectivePhaseIdx ? "✓" : String(i + 1)}</span>
                  <div className="ws-draw-step-body">
                    <div className="ws-draw-step-title"><span>{label}</span><span className="ws-draw-step-state">{phaseStateLabel(i)}</span></div>
                    <div className="ws-draw-step-desc">{phaseDescs[i]}</div>
                  </div>
                </li>
              ))}
            </ol>
            <div className="ws-progress" aria-hidden="true"><i style={{ width: Math.min(100, Math.round(((Math.min(effectivePhaseIdx, 3) + 1) / 4) * 100)) + "%" }}></i></div>
            <div className="ws-actions">
              <button className="btn sm ghost" type="button" onClick={cancelDraw}>{__t("取消")}</button>
              <button className="btn sm" type="button" onClick={continueInBackground}>{__t("后台继续")}</button>
            </div>
          </div>
        </div>
      ) : null}

      {drawing && drawingHidden ? (
        <div className="ws-drawing-chip" role="status">
          <span>{__t("正在后台抽卡…")}</span>
          <button className="btn sm ghost" type="button" onClick={() => setDrawingHidden(false)}>{__t("查看进度")}</button>
          <button className="btn sm ghost" type="button" onClick={cancelDraw}>{__t("取消")}</button>
        </div>
      ) : null}

      {confirmOpen && draft ? (
        <div className="ws-overlay" role="dialog" aria-modal="true" aria-label={__t("确认创建剧本")}>
          <div className="ws-modal">
            <h2>{__t("创建剧本《{0}》？", [draft.public.title])}</h2>
            <div className="ws-meta">
              <div><span>{__t("我的角色")}</span><strong>{myChar ? myChar.name : __t("不设置（导演视角）")}</strong></div>
              <div><span>{__t("默认视角")}</span><strong>{myCharacterRef && effectiveMode === "immersive" ? __t("我的视角 · {0}", [myChar?.name || ""]) : __t("导演视角（全知）")}</strong></div>
              <div><span>{__t("剧本类型")}</span><strong>{effectiveMode === "immersive" ? __t("沉浸剧本") : __t("导演剧本")}</strong></div>
              <div><span>{__t("第一场")}</span><strong>{__t("第一章 · {0}", [draft.public.openingScene.title])}</strong></div>
              <div><span>{__t("来源")}</span><strong>{__t("AI 工坊（workshop）")}</strong></div>
            </div>
            {publishError ? <div className="ws-alert error" role="alert">{publishError}</div> : null}
            <div className="ws-actions">
              <button className="btn ghost" type="button" disabled={publishing} onClick={() => setConfirmOpen(false)}>{__t("再想想")}</button>
              <button className="btn primary" type="button" disabled={publishing} onClick={() => void doPublish()}>{publishing ? __t("创建中…") : __t("创建并进入")}</button>
            </div>
            <p className="ws-hint">{__t("确认后事务创建 1 章 1 场与初始状态（0 回合 / 0 事件）；失败不会产生半个剧本。")}</p>
          </div>
        </div>
      ) : null}

      {leaveOpen ? (
        <div className="ws-overlay" role="dialog" aria-modal="true" aria-label={__t("离开确认")}>
          <div className="ws-modal">
            <h2>{__t("要离开剧本工坊吗？")}</h2>
            <p className="ws-hint">{__t("当前草案有未发布的内容。可以保存到本机草稿后离开，或直接离开；草稿只保存在本机浏览器。")}</p>
            <div className="ws-actions">
              <button className="btn primary" type="button" onClick={saveAndLeave}>{__t("保存到本机草稿并离开")}</button>
              <button className="btn" type="button" onClick={() => { setLeaveOpen(false); onExit(); }}>{__t("直接离开")}</button>
              <button className="btn ghost" type="button" onClick={() => setLeaveOpen(false)}>{__t("继续编辑")}</button>
            </div>
          </div>
        </div>
      ) : null}

    </div>
  );
}
