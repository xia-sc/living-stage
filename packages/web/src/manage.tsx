// M1 收尾的管理类弹层：新增人物、结束本场人物确认、重新生成上回合、事件日志、剧本库。
import { t as __t } from "./i18n.ts";
import { useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { isAbortError, useApi } from "./api.ts";
import { AMBIENT_PRESETS, BACKGROUND_PRESETS, backgroundImageFor } from "./atmosphere.ts";
import { readCoverFromPackageBytes } from "./archive.ts";
import { safeImageSrc } from "./safe.ts";
import { DirectorPanel } from "./director-panel.tsx";
import { SelectCombo } from "./select-combo.tsx";
import { PERFORMANCE_TEMPLATES } from "./polish.ts";
import type { BranchInfo, RunTurnResult, SceneSnapshot, ScriptListItem, ScriptSnapshot, StageBlock, TurnInputPartKind, TurnSnapshot } from "./types.ts";

function Ico({ name, sm, className }: { name: string; sm?: boolean; className?: string }) {
  return <svg className={"icon" + (sm ? " sm" : "") + (className ? " " + className : "")} aria-hidden="true"><use href={"#i-" + name} /></svg>;
}

function Dlg({ title, sub, wide, onClose, footer, children }: { title: string; sub?: string; wide?: boolean; onClose: () => void; footer?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { const d = ref.current; if (!d) return; if (typeof d.showModal === "function" && !d.open) d.showModal(); return () => { if (d.open) d.close(); }; }, []);
  return (
    <dialog ref={ref} className={"modal" + (wide ? " wide" : "")} aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="modal-head"><div><h2 className="modal-title" id={titleId}>{title}</h2>{sub ? <p className="modal-sub">{sub}</p> : null}</div>
        <button className="iconbtn" type="button" aria-label={__t("关闭")} onClick={onClose}><Ico name="x" /></button></div>
      <div className="modal-body">{children}</div>
      {footer ? <div className="modal-foot">{footer}</div> : null}
    </dialog>
  );
}

export function AddCharacterModal({ scriptId, scene, onClose, onSaved, showToast }: { scriptId: string; scene: SceneSnapshot | null; onClose: () => void; onSaved: () => Promise<void> | void; showToast: (m: string) => void }) {
  const api = useApi();
  const [name, setName] = useState(""); const [role, setRole] = useState(""); const [tier, setTier] = useState("bit"); const [purpose, setPurpose] = useState("");
  const [addToScene, setAddToScene] = useState(true); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function submit() {
    if (!name.trim()) { setError(__t("需要人物名")); return; } setBusy(true); setError("");
    try { await api.addCharacter(scriptId, { name: name.trim(), role, tier, purpose, sceneId: scene?.id, addToScene }); await onSaved(); showToast(__t("已新增 ") + name.trim()); onClose(); }
    catch (e) { setError(__t("新增失败：") + (e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Dlg title={__t("新增人物")} sub={__t("默认场次人物（bit）会加入本场并在场末确认归档或提升；也可直接建为章节/常驻/主演")} onClose={onClose}
      footer={<><button className="btn ghost" type="button" onClick={onClose}>{__t("取消")}</button><button className="btn primary" type="button" disabled={busy} onClick={() => void submit()}>{busy ? __t("新增中…") : __t("新增人物")}</button></>}>
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      <div className="manage-fields">
        <label>{__t("人物名")}<input value={name} onChange={(e) => setName(e.target.value)} placeholder={__t("如：老周、酒保")} /></label>
        <label>{__t("身份 / 职业")}<input value={role} onChange={(e) => setRole(e.target.value)} placeholder={__t("如：码头更夫")} /></label>
        <label>{__t("层级")}<SelectCombo ariaLabel={__t("层级")} value={tier} options={[{ value: "bit", label: __t("场次人物（默认）") }, { value: "arc", label: __t("章节人物") }, { value: "recurring", label: __t("常驻") }, { value: "lead", label: __t("主演") }]} onChange={(v) => setTier(v)} /></label>
        <label>{__t("一句话目的")}<input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder={__t("可选")} /></label>
        <label className="mf-full" style={{ flexDirection: "row", alignItems: "center", gap: "6px" }}><input type="checkbox" checked={addToScene} onChange={(e) => setAddToScene(e.target.checked)} style={{ width: "auto" }} /><span>{__t("创建后加入当前场次（{0}）", [scene ? scene.title : __t("无场次")])}</span></label>
      </div>
    </Dlg>
  );
}

export function EndSceneModal({ scriptId, sceneId, sceneTitle, onClose, onDone, showToast }: { scriptId: string; sceneId: string; sceneTitle: string; onClose: () => void; onDone: () => Promise<void> | void; showToast: (m: string) => void }) {
  const api = useApi();
  const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [candidates, setCandidates] = useState<any[]>([]);
  const [choices, setChoices] = useState<Record<string, "promote" | "archive">>({}); const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    api.endPreview(scriptId, sceneId).then((r) => { if (!alive) return; setCandidates(r.candidates || []); const next: Record<string, "promote" | "archive"> = {}; for (const c of r.candidates || []) next[c.id] = c.suggestion === "promote" ? "promote" : "archive"; setChoices(next); setLoading(false); })
      .catch((e: Error) => { if (!alive || isAbortError(e)) return; setError(__t("读取场末人物失败：") + e.message); setLoading(false); });
    return () => { alive = false; };
  }, [scriptId, sceneId]);
  async function confirm() {
    setBusy(true); setError("");
    try {
      const decisions = candidates.map(c => ({ characterId: c.id, action: choices[c.id] || "archive" }));
      const r = await api.endScene(scriptId, sceneId, decisions);
      await onDone();
      const promoted = r.resolved.filter((x: any) => x.action === "promote").map((x: any) => x.name);
      const archived = r.resolved.filter((x: any) => x.action === "archive").map((x: any) => x.name);
      const summaryErr = r.summaryErrors && r.summaryErrors.length
        ? r.summaryErrors.map((x: unknown) => (x && typeof x === "object" && "message" in (x as Record<string, unknown>)) ? String((x as Record<string, unknown>).message) : String(x)).join("；")
        : "";
      showToast(__t("本场已结束") + (promoted.length ? __t(" · 提升：") + promoted.join("、") : "") + (archived.length ? __t(" · 归档：") + archived.join("、") : "") + (summaryErr ? __t(" · 摘要生成失败：") + summaryErr : ""));
      onClose();
    } catch (e) { setError(__t("结束本场失败：") + (e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Dlg wide title={__t("结束本场 · 人物确认")} sub={"“" + sceneTitle + __t("” · 场末由你确认新具名场次人物的去向（模型只给建议）")} onClose={onClose}
      footer={<><button className="btn ghost" type="button" onClick={onClose}>{__t("取消")}</button><button className="btn primary" type="button" disabled={loading || busy} onClick={() => void confirm()}>{busy ? __t("结束中…") : __t("确认结束本场")}</button></>}>
      {loading ? <div className="boot"><span className="spinner" aria-hidden="true"></span>{__t("读取场末人物…")}</div> : null}
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      {!loading && candidates.length === 0 ? <div className="insp-note">{__t("本场没有新引入的场次人物（场次人物）。确认后本场标记为「已结束」，之后不能再发送回合。")}</div> : null}
      {candidates.map(c => (
        <div className="cand-row" key={c.id}>
          <div className="cand-head"><span className="char-avatar" aria-hidden="true" style={{ width: "24px", height: "24px", fontSize: "11px" }}>{String(c.name || "?").slice(0, 1)}</span><strong style={{ fontFamily: "var(--font-serif)", fontSize: "14px" }}>{c.name}</strong><span className="tier-tag bit">{__t("场次")}</span><span className="pill plain" style={{ fontSize: "10px" }}>{c.role || __t("临时人物")}</span><span className="pill gold" style={{ fontSize: "10px" }}>{__t("建议：{0}", [c.suggestion === "promote" ? __t("提升为章节人物") : __t("保持场次并归档")])}</span></div>
          <div className="cand-desc">{c.purpose || __t("（没有一句话目的）")}{c.goals?.length ? __t(" · 目标：") + c.goals.join("、") : ""}{c.knows?.length ? __t(" · 已知：") + c.knows.length + __t(" 条事实") : ""}</div>
          <div className="cand-actions">
            <button className="btn sm" type="button" aria-pressed={choices[c.id] === "promote"} onClick={() => setChoices(prev => ({ ...prev, [c.id]: "promote" }))}>{__t("提升为章节人物")}</button>
            <button className="btn sm" type="button" aria-pressed={choices[c.id] === "archive"} onClick={() => setChoices(prev => ({ ...prev, [c.id]: "archive" }))}>{__t("保持场次并归档")}</button>
          </div>
        </div>
      ))}
    </Dlg>
  );
}

export function RegenerateModal({ scriptId, turn, scene, characters, playerId, isPlayerView, onClose, onDone, showToast }: { scriptId: string; turn: TurnSnapshot; scene: SceneSnapshot | null; characters: { id: string; name: string }[]; playerId: string; isPlayerView: boolean; onClose: () => void; onDone: (result: RunTurnResult) => Promise<void> | void; showToast: (m: string) => void }) {
  const api = useApi();
  type RegenPart = { id: number; kind: TurnInputPartKind; characterId?: string; text: string };
  const partSeq = useRef(0);
  const makePart = (kind: TurnInputPartKind, characterId?: string, text = ""): RegenPart => ({ id: ++partSeq.current, kind, ...(kind === "character" ? { characterId: characterId || "" } : {}), text });
  const [input, setInput] = useState(turn.input); const [speaker, setSpeaker] = useState(turn.speaker); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [parts, setParts] = useState<RegenPart[] | null>(() => turn.inputParts && turn.inputParts.length ? turn.inputParts.map(p => makePart(p.kind, p.characterId, p.text)) : null);
  const nameOf = new Map(characters.map(c => [c.id, c.name]));
  const speakerLabel = (id: string) => id === "director" ? __t("导演指令") : id === "narrator" ? __t("旁白") : id === playerId ? __t("我 · ") + (nameOf.get(id) || id) : __t("扮演 ") + (nameOf.get(id) || id);
  const opts: { id: string; label: string }[] = [{ id: "director", label: __t("导演指令") }, { id: "narrator", label: __t("旁白") }, ...(scene?.cast || []).map(id => ({ id, label: speakerLabel(id) }))];
  // 当前回合说者若已不在本场 cast（已归档/召回/旧回合），补齐 option，避免下拉显示首项而 state 仍为旧说者。
  if (!opts.some(o => o.id === speaker)) opts.push({ id: speaker, label: speakerLabel(speaker) });
  const partValue = (p: RegenPart) => p.kind === "character" ? "character:" + (p.characterId || "") : p.kind;
  const partCharFallback = playerId && nameOf.has(playerId) ? playerId : ((scene?.cast || []).find(id => id !== playerId) || (scene?.cast || [])[0] || "");
  const basePartOpts = [
    ...(playerId && nameOf.has(playerId) ? [{ value: "character:" + playerId, label: __t("角色 · {0}（我）", [nameOf.get(playerId) || playerId]) }] : []),
    ...(scene?.cast || []).filter(id => id !== playerId).map(id => ({ value: "character:" + id, label: __t("角色 · {0}", [nameOf.get(id) || id]) })),
    { value: "action", label: __t("动作 / 环境") },
    { value: "narration", label: __t("旁白") },
    { value: "director", label: __t("导演指令") },
  ];
  const partOpts = (p: RegenPart) => {
    const v = partValue(p);
    if (p.kind === "character" && !basePartOpts.some(o => o.value === v)) return [{ value: v, label: __t("角色 · {0}", [nameOf.get(p.characterId || "") || p.characterId || "?"]) }, ...basePartOpts];
    return basePartOpts;
  };
  const partGroup = (kind: TurnInputPartKind) => kind === "character" ? "char" : kind;
  const partPlaceholder = (p: RegenPart) => {
    if (p.kind === "character") {
      const nm = nameOf.get(p.characterId || "") || p.characterId || "";
      if (p.characterId === playerId) return __t("以 {0} 的身份说话或行动……（用户输入，AI 不会替 ta 接台词）", [nm]);
      return __t("以 {0} 的身份说话或行动……", [nm]);
    }
    if (p.kind === "action") return __t("描写场上动作、环境、光线与氛围……");
    if (p.kind === "narration") return __t("写一段希望入戏的旁白……");
    return __t("给 AI 的演出要求；只作为指导，不会原样念进正文……");
  };
  function kindFromSpeaker(spk: string): { kind: TurnInputPartKind; characterId?: string } {
    if (spk === "director") return { kind: "director" };
    if (spk === "narrator") return { kind: "narration" };
    return { kind: "character", characterId: spk };
  }
  function nextRegenKind(list: RegenPart[]): { kind: TurnInputPartKind; characterId?: string } {
    if (!list.some(p => p.kind === "action")) return { kind: "action" };
    if (!list.some(p => p.kind === "narration")) return { kind: "narration" };
    if (!list.some(p => p.kind === "director")) return { kind: "director" };
    if (partCharFallback) return { kind: "character", characterId: partCharFallback };
    return { kind: "director" };
  }
  function focusRegenPart(id: number) { window.setTimeout(() => { const el = document.getElementById("regen-part-" + id) as HTMLTextAreaElement | null; if (el) el.focus(); }, 0); }
  function openMulti() {
    if (parts) return;
    const base = kindFromSpeaker(speaker);
    const first = makePart(base.kind, base.characterId, input.trim());
    const next = nextRegenKind([first]);
    const second = makePart(next.kind, next.characterId, "");
    setParts([first, second]);
    if (input.trim()) setInput("");
    focusRegenPart(second.id);
  }
  function switchToSingle() {
    if (!parts) return;
    const first = parts.find(p => p.text.trim()) || parts[0];
    setInput(parts.map(p => p.text.trim()).filter(Boolean).join("\n"));
    if (first) {
      if (first.kind === "director") setSpeaker("director");
      else if (first.kind === "narration") setSpeaker("narrator");
      else if (first.kind === "action") setSpeaker("director");
      else setSpeaker(first.characterId || speaker);
    }
    setParts(null);
  }
  function addRegenPart() {
    const list = parts || [];
    const next = nextRegenKind(list);
    const part = makePart(next.kind, next.characterId, "");
    setParts([...list, part]);
    focusRegenPart(part.id);
  }
  function removeRegenPart(id: number) {
    const list = parts || [];
    if (list.length <= 1) return;
    setParts(list.filter(p => p.id !== id));
  }
  function moveRegenPart(id: number, dir: -1 | 1) {
    setParts(prev => {
      if (!prev) return prev;
      const i = prev.findIndex(p => p.id === id); const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = prev.slice(); const tmp = next[i]!; next[i] = next[j]!; next[j] = tmp;
      return next;
    });
  }
  function changeRegenPartType(id: number, value: string) {
    const isChar = value.startsWith("character:");
    const kind: TurnInputPartKind = isChar ? "character" : value === "action" || value === "narration" || value === "director" ? value : "director";
    const characterId = isChar ? value.slice("character:".length) : undefined;
    setParts(prev => prev ? prev.map(p => p.id === id ? { id: p.id, kind, ...(kind === "character" ? { characterId } : {}), text: p.text } : p) : prev);
  }
  async function confirm() {
    const cleanParts = parts ? parts.map(p => ({ kind: p.kind, ...(p.kind === "character" ? { characterId: p.characterId || "" } : {}), text: p.text.trim() })).filter(p => p.text.length > 0) : null;
    if (parts ? !cleanParts || !cleanParts.length : !input.trim()) { setError(__t("输入不能为空")); return; }
    setBusy(true); setError("");
    try {
      const patch = parts ? { parts: cleanParts!, view: isPlayerView ? "player" as const : "director" as const } : { input: input.trim(), speaker, view: isPlayerView ? "player" as const : "director" as const };
      const res = await api.retryTurn(scriptId, turn.id, patch);
      if (res.status !== "ok") {
        // 重新生成失败：保留弹窗、展示服务端校验/错误文案，不调用 onDone、不关闭（旧回合与状态由服务端保持）。
        const msg = res.errors && res.errors.length ? res.errors.map(e => e.message).join("；") : res.status;
        setError(__t("本轮未通过校验：") + msg);
        showToast(__t("重新生成完成，但本轮未通过校验"));
        return;
      }
      await onDone(res); showToast(__t("已重新生成上回合并重算状态")); onClose();
    }
    catch (e) { if (isAbortError(e)) return; setError(__t("重新生成失败：") + (e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Dlg title={__t("重新生成上回合")} sub={__t("先撤销该回合写入的状态事件，再用相同或修改后的输入重跑主演出与场记；旧回合标记为已替换，历史只追加。")} onClose={onClose}
      footer={<><button className="btn ghost" type="button" onClick={onClose}>{__t("取消")}</button><button className="btn primary" type="button" disabled={busy} onClick={() => void confirm()}>{busy ? __t("主演出与场记生成中…（约几十秒）") : __t("重新生成")}</button></>}>
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      {parts ? (
        <div className="field">
          <div className="regen-head">
            <span className="flabel">{__t("本轮输入 · 多段（可修改）")}</span>
            <button className="mini" type="button" disabled={busy} onClick={switchToSingle}>{__t("切回单段")}</button>
          </div>
          <div className="regen-parts" aria-label={__t("多段输入列表")}>
            {parts.map((p, idx) => (
              <div className="seg-row" data-group={partGroup(p.kind)} data-kind={p.kind} key={p.id}>
                <SelectCombo className="seg-kind" ariaLabel={__t("段类型")} value={partValue(p)} options={partOpts(p)} onChange={(v) => changeRegenPartType(p.id, v)} disabled={busy} />
                <textarea id={"regen-part-" + p.id} className="seg-text" rows={2} disabled={busy} aria-label={__t("段内容")} value={p.text} placeholder={partPlaceholder(p)}
                  onChange={(e) => { const val = e.target.value; setParts(prev => prev ? prev.map(x => x.id === p.id ? { ...x, text: val } : x) : prev); }} />
                <div className="seg-tools">
                  <button className="seg-tool" type="button" disabled={busy || idx === 0} aria-label={__t("上移这一段")} title={__t("上移这一段")} onClick={() => moveRegenPart(p.id, -1)}><Ico name="chev" sm className="flip" /></button>
                  <button className="seg-tool" type="button" disabled={busy || idx === parts.length - 1} aria-label={__t("下移这一段")} title={__t("下移这一段")} onClick={() => moveRegenPart(p.id, 1)}><Ico name="chev" sm /></button>
                  <button className="seg-tool" type="button" disabled={busy || parts.length <= 1} aria-label={__t("删除这一段")} title={__t("删除这一段")} onClick={() => removeRegenPart(p.id)}><Ico name="x" sm /></button>
                </div>
              </div>
            ))}
          </div>
          <div className="regen-modal-foot">
            <button className="add-seg" type="button" disabled={busy} onClick={addRegenPart}>{__t("＋ 加一段")}</button>
            <span className="multi-hint">{__t("每段单独选身份 · 可上下调整顺序")}</span>
          </div>
        </div>
      ) : (
        <>
          <div className="field">
            <div className="regen-head">
              <label htmlFor="regen-input">{__t("本轮输入（可修改）")}</label>
              <button className="multi-open" type="button" disabled={busy} onClick={openMulti}>{__t("＋ 加一段")}</button>
            </div>
            <textarea id="regen-input" className="input" style={{ height: "86px", padding: "8px 10px", lineHeight: 1.6 }} value={input} onChange={(e) => setInput(e.target.value)}></textarea>
          </div>
          <div className="field"><label htmlFor="regen-speaker">{__t("说者")}</label><SelectCombo id="regen-speaker" ariaLabel={__t("说者")} value={speaker} options={opts.map(o => ({ value: o.id, label: o.label }))} onChange={(v) => setSpeaker(v)} /></div>
        </>
      )}
    </Dlg>
  );
}

export function EventsPanel({ scriptId, branchId, open, refreshKey }: { scriptId: string; branchId: string; open: boolean; refreshKey: string }) {
  const api = useApi();
  const [events, setEvents] = useState<any[] | null>(null); const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    let alive = true; const ctrl = new AbortController();
    setEvents(null); setError("");
    api.events(scriptId, { branchId: branchId || undefined, signal: ctrl.signal })
      .then(r => { if (alive) setEvents(r.events || []); })
      .catch((e: Error) => { if (alive && !isAbortError(e)) setError(e.message); });
    return () => { alive = false; ctrl.abort(); };
  }, [scriptId, branchId, open, refreshKey]);
  if (error) return <div className="error-banner" role="alert">{__t("读取事件失败：{0}", [error])}</div>;
  if (!events) return <div className="rail-empty">{__t("读取事件日志…")}</div>;
  const list = [...events].sort((a, b) => b.seq - a.seq);
  return (
    <div>
      <div className="insp-note" style={{ marginBottom: "10px" }}>{__t("事件只追加：回合操作（model）与你的撤销/编辑（user/system）都会出现在这里；模型回合的 diff 通过每条回合上的「状态变化」进入。")}</div>
      {list.length === 0 ? <div className="rail-empty">{__t("尚无事件。")}</div> : list.map(ev => (
        <div className="ev-row" key={ev.seq}>
          <div className="ev-head"><span className="seq">#{ev.seq}</span><span className="pill plain" style={{ fontSize: "10px" }}>{ev.source}</span><span style={{ color: "var(--text-muted)", fontSize: "10.5px" }}>{ev.turnId ? __t("回合 ") + ev.turnId.split("-").slice(-1)[0] : __t("非回合")} · {(() => { try { return new Date(ev.createdAt).toLocaleString("zh-CN", { hour12: false }); } catch { return ev.createdAt; } })()}</span></div>
          {(ev.operations || []).length === 0 ? <div className="ev-ops">{__t("（无状态操作）")}</div> : (ev.operations || []).map((o: any, i: number) => <div className="ev-ops" key={i}>· {o.op?.op || o.op?.kind || "op"}{o.op?.characterId ? " 「" + o.op.characterId + "」" : o.op?.threadId ? " 「" + o.op.threadId + "」" : o.op?.factId ? " 「" + o.op.factId + "」" : ""}{o.evidence ? __t(" · 证据：") + String(o.evidence).slice(0, 60) : ""}</div>)}
        </div>
      ))}
    </div>
  );
}

const OP_MINI: Record<string, string> = { setMood: "情绪", move: "位置", setAliveStatus: "状态", learnFact: "得知事实", forgetFact: "遗忘事实", addFact: "新增事实", removeFact: "删除事实", addGoal: "新增目标", removeGoal: "移除目标", addCondition: "状况", removeCondition: "解除状况", addItem: "物品", removeItem: "移除物品", setRelationship: "关系", advanceThread: "线索", addThread: "新增线索", removeThread: "删除线索", addLocation: "地点", introduceCharacter: "引入人物", recallCharacter: "召回入场" };
function eventOpsText(ev: any): string {
  const ops = ev.operations || []; if (!ops.length) return __t("（无状态操作）");
  return ops.map((o: any) => { const d = o.op || {}; const lbl = __t(OP_MINI[d.op] || d.op || "op"); const who = d.characterId ? "「" + d.characterId + "」" : ""; const what = d.mood || d.goal || d.item || d.condition || d.content || d.stance || d.status || d.note || d.name || d.locationId || ""; return lbl + who + (what ? "：" + String(what).slice(0, 28) : ""); }).join("；");
}

/** M2-2 分支与回放：分支切换 / 新建；事件时间线 + 任意序号状态预览；回退（追加 system 逆操作）或从该序号建分支。 */
export function BranchReplayModal({ scriptId, currentBranchId, branches, mainBranchId, characters, locations, onClose, onSelectBranch, onChanged, showToast }: {
  scriptId: string; currentBranchId: string; branches: BranchInfo[]; mainBranchId: string;
  characters: { id: string; name: string }[]; locations: { id: string; name: string }[];
  onClose: () => void; onSelectBranch: (branchId: string) => Promise<void> | void; onChanged: () => Promise<void> | void; showToast: (m: string) => void;
}) {
  const api = useApi();
  const [events, setEvents] = useState<any[] | null>(null);
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const [preview, setPreview] = useState<any | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const pickSeqRef = useRef(0);
  const loadEvents = async () => {
    pickSeqRef.current += 1; setEvents(null); setError(""); setPreview(null); setSelectedSeq(null);
    try { const r = await api.events(scriptId, { branchId: currentBranchId || undefined }); setEvents(r.events || []); }
    catch (e) { if (!isAbortError(e)) setError(__t("读取事件失败：") + (e as Error).message); }
  };
  useEffect(() => { void loadEvents(); }, [scriptId, currentBranchId]);
  const list = [...(events || [])].sort((a, b) => Number(b.seq) - Number(a.seq));
  const latestSeq = events && events.length ? Math.max(...events.map((e: any) => Number(e.seq) || 0)) : 0;
  const currentBranch = branches.find(b => b.id === currentBranchId);
  const canCreate = events !== null && busy === "";
  async function pick(seq: number) {
    const mySeq = ++pickSeqRef.current;
    setSelectedSeq(seq); setPreview(null); setError("");
    try { const r = await api.replay(scriptId, seq, { branchId: currentBranchId || undefined }); if (pickSeqRef.current !== mySeq) return; setPreview(r); }
    catch (e) { if (pickSeqRef.current !== mySeq || isAbortError(e)) return; setError(__t("回放预览失败：") + (e as Error).message); }
  }
  async function createBranch(fromSeq: number) {
    if (events === null) return;
    setBusy("create"); setError("");
    try { const r = await api.createBranch(scriptId, { name: name.trim() || undefined, fromSeq }, { branchId: currentBranchId || undefined }); showToast(__t("已创建分支「") + r.branch.name + __t("」，准备切换")); await onSelectBranch(r.branch.id); }
    catch (e) { setError(__t("创建分支失败：") + (e as Error).message); } finally { setBusy(""); }
  }
  async function doRollback(seq: number) {
    if (!window.confirm(__t("回退到事件序号 #") + seq + __t("？将以逆操作追加一条 system 事件（历史保留），当前状态回到该序号投影。"))) return;
    setBusy("rollback"); setError("");
    try { await api.rollbackTo(scriptId, seq, { branchId: currentBranchId || undefined }); await onChanged(); await loadEvents(); showToast(__t("已回退到 #") + seq + __t("（历史保留）")); }
    catch (e) { setError(__t("回退失败：") + (e as Error).message); } finally { setBusy(""); }
  }
  const locName = (id: string) => locations.find(l => l.id === id)?.name || id || __t("未知");
  return (
    <Dlg wide title={__t("分支与回放")} sub={__t("事件流只追加不删；回退写成 system 逆操作。分支从指定序号的状态基线分叉，之后事件 / 回合互相独立；章节、场次等静态资料与场次结束状态为剧本级共享。")} onClose={onClose} footer={<button className="btn ghost" type="button" onClick={onClose}>{__t("关闭")}</button>}>
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      <div className="br-branch-row" role="group" aria-label={__t("分支切换")}>
        {branches.map(b => (
          <button key={b.id} className={"btn sm" + (b.id === currentBranchId ? " primary" : " ghost")} type="button" disabled={b.id === currentBranchId || busy !== ""} onClick={() => void onSelectBranch(b.id)}>
            {b.id === mainBranchId ? __t("主线") : b.name}{b.id === currentBranchId ? __t(" · 当前") : ""}{b.id !== mainBranchId ? __t("（从 #") + b.fromSeq + __t(" 分出）") : ""}
          </button>
        ))}
      </div>
      <div className="br-create">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={__t("新分支名（可选）")} aria-label={__t("新分支名")} />
        <button className="btn sm" type="button" disabled={!canCreate} onClick={() => void createBranch(latestSeq)} title={latestSeq ? __t("从当前分支最新事件序号 #") + latestSeq + __t(" 分叉") : __t("当前分支还没有事件，从初始状态基线分叉")}>{busy === "create" ? __t("创建中…") : __t("从当前尾部建分支")}</button>
        <span className="te-hint">{__t("当前：{0}{1}", [currentBranchId === mainBranchId ? __t("主线") : (currentBranch?.name || __t("分支")), currentBranch ? __t("（起点 #") + currentBranch.fromSeq + "）" : ""])}</span>
      </div>
      <div className="br-events">
        <div className="rail-label"><span>{__t("事件回放（点击预览该序号状态）")}</span><span>{__t("{0}条", [events ? events.length : "…"])}</span></div>
        {!events ? <div className="rail-empty">{__t("读取事件中…")}</div> : list.length === 0 ? <div className="rail-empty">{__t("当前分支尚无事件。")}</div> : list.map(ev => (
          <button key={ev.seq} className={"br-ev" + (selectedSeq === ev.seq ? " active" : "")} type="button" data-seq={ev.seq} onClick={() => void pick(Number(ev.seq))}>
            <span className="br-ev-head"><span className="seq">#{ev.seq}</span><span className="pill plain" style={{ fontSize: "10px" }}>{ev.source}</span>{ev.turnId ? <span>{__t("回合 {0}", [String(ev.turnId).slice(-6)])}</span> : <span>{__t("非回合事件")}</span>}<span>{String(ev.createdAt || "").replace("T", " ").slice(0, 19)}</span></span>
            <span className="br-ev-ops">{eventOpsText(ev)}</span>
          </button>
        ))}
      </div>
      {selectedSeq === null ? <div className="insp-note">{__t("点击上方任一事件，预览「该序号时」的状态，并可从该序号建分支或回退；也可以在顶部输入名字从当前尾部建分支。")}</div> : (
        <div className="br-preview">
          {!preview ? <div className="rail-empty">{__t("读取回放状态…")}</div> : <>
            <div className="br-preview-title">{__t("事件 #{0}时的状态投影", [preview.seq])}<span>{__t("（此前 {0}条事件）", [preview.eventCount])}</span></div>
            <div className="br-chars">{characters.map(c => { const st = preview.state?.characters?.[c.id]; if (!st) return null; return <div className="br-char" key={c.id}><strong>{c.name}</strong><span>{st.aliveStatus} · {st.mood || "—"} · @{locName(st.locationId)}</span></div>; })}</div>
            <div className="br-facts">{__t("事实 {0}条 · 线索 {1}条", [Object.keys(preview.state?.facts || {}).length, Object.keys(preview.state?.threads || {}).length])}</div>
            <div className="br-actions">
              <button className="btn sm" type="button" disabled={!canCreate} onClick={() => void createBranch(selectedSeq)}>{__t("从此序号建分支")}</button>
              <button className="btn sm ghost" type="button" disabled={busy !== ""} onClick={() => void doRollback(selectedSeq)}>{busy === "rollback" ? __t("回退中…") : __t("回退到此序号")}</button>
              <span className="te-hint">{__t("回退 = 追加 system 逆操作；不删除历史事件与回合。")}</span>
            </div>
          </>}
        </div>
      )}
    </Dlg>
  );
}

function turnDraft(bs: StageBlock[]): DraftBlock[] { return bs.map(b => b.kind === "dialogue" ? { kind: "dialogue", characterId: b.characterId, text: b.text } : { kind: b.kind, text: b.text }); }
function draftBlocks(ds: DraftBlock[]): any[] { return ds.map(d => d.kind === "dialogue" ? { kind: "dialogue", characterId: d.characterId || "", text: d.text } : { kind: d.kind, text: d.text }); }
type DraftBlock = { kind: "narration" | "dialogue" | "action"; characterId?: string; text: string };
function blocksText(bs: StageBlock[], names: Map<string, string>): string {
  return bs.map(b => b.kind === "dialogue" ? (names.get(b.characterId) || b.characterId) + "：" + b.text : b.kind === "narration" ? __t("（旁白）") + b.text : "（" + b.text + "）").join("\n");
}

/** M2-2 回合编辑：手动改舞台块（不自动改状态）；生成 / 采用 swipe 备选；最新回合可独立重算状态（仅最新 + 本场未结束）。 */
export function TurnEditModal({ scriptId, turn, isLatest, sceneDone, characters, onClose, onReload, showToast }: {
  scriptId: string; turn: TurnSnapshot; isLatest: boolean; sceneDone: boolean;
  characters: { id: string; name: string }[];
  onClose: () => void; onReload: () => Promise<void> | void; showToast: (m: string) => void;
}) {
  const api = useApi();
  const [draft, setDraft] = useState<DraftBlock[]>(() => turnDraft(turn.blocks || []));
  const [swipes, setSwipes] = useState<StageBlock[][]>(() => (turn.swipes || []).map(s => s.map(b => ({ ...b }))));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const nameMap = new Map(characters.map(c => [c.id, c.name]));
  const canRecompute = isLatest && !sceneDone;
  const updateBlock = (i: number, patch: Partial<DraftBlock>) => setDraft(prev => prev.map((b, j) => j === i ? ({ ...b, ...patch } as DraftBlock) : b));
  function setKind(i: number, kind: string) { setDraft(prev => prev.map((b, j) => { if (j !== i) return b; if (kind === "dialogue") return { kind: "dialogue", characterId: b.characterId || characters[0]?.id || "", text: b.text }; return { kind: kind as "narration" | "action", text: b.text }; })); }
  function move(i: number, dir: number) { setDraft(prev => { const j = i + dir; if (j < 0 || j >= prev.length) return prev; const next = prev.slice(); const tmp = next[i]!; next[i] = next[j]!; next[j] = tmp; return next; }); }
  async function doSave(recomputeAfter: boolean) {
    setError(""); setBusy("save");
    try {
      await api.updateTurn(scriptId, turn.id, { blocks: draftBlocks(draft) });
      if (recomputeAfter) {
        try { setBusy("recompute"); const r = await api.recomputeTurn(scriptId, turn.id); await onReload(); showToast(__t("已保存正文并重算状态 · 状态变化 ") + (r.diff?.length || 0) + __t(" 项")); }
        catch (er) { await onReload(); setError(__t("正文已保存，但状态重算失败：") + (er as Error).message); showToast(__t("正文已保存，状态重算失败")); }
      } else { await onReload(); showToast(__t("正文已保存（未重算状态）")); }
    } catch (e) { setError(__t("保存失败：") + (e as Error).message); } finally { setBusy(""); }
  }
  async function doRecompute() {
    setError(""); setBusy("recompute");
    try { const r = await api.recomputeTurn(scriptId, turn.id); await onReload(); showToast(__t("已重算本回合状态 · 状态变化 ") + (r.diff?.length || 0) + __t(" 项")); }
    catch (e) { setError(__t("重算状态失败：") + (e as Error).message); } finally { setBusy(""); }
  }
  async function genSwipe() {
    setError(""); setBusy("swipe");
    try { const r = await api.swipeTurn(scriptId, turn.id); setSwipes((r.turn.swipes || []).map((s: StageBlock[]) => s.map(b => ({ ...b })))); await onReload(); showToast(__t("已生成备选（swipe）")); }
    catch (e) { setError(__t("生成备选失败：") + (e as Error).message); } finally { setBusy(""); }
  }
  async function applySwipe(i: number) {
    setError(""); setBusy("apply" + i);
    try { const r = await api.applyTurnSwipe(scriptId, turn.id, i); setDraft(turnDraft(r.turn.blocks || [])); setSwipes((r.turn.swipes || []).map((s: StageBlock[]) => s.map(b => ({ ...b })))); await onReload(); showToast(__t("已采用备选为正文（未重算状态）")); }
    catch (e) { setError(__t("采用备选失败：") + (e as Error).message); } finally { setBusy(""); }
  }
  return (
    <Dlg wide title={__t("编辑回合 · Turn ") + String(turn.index + 1).padStart(2, "0")} sub={__t("手动编辑舞台块并保存（不改状态）；生成 / 采用 swipe 备选；最新回合可独立重算状态（重跑场记 → 校验 → 追加新事件；历史只增不删）。")} onClose={onClose} footer={<button className="btn ghost" type="button" onClick={onClose}>{__t("关闭")}</button>}>
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      <div className="te-list">
        {draft.map((b, i) => (
          <div className="te-block" key={i} data-block={i}>
            <div className="te-row">
              <SelectCombo size="sm" ariaLabel={__t("第 ") + (i + 1) + __t(" 块类型")} value={b.kind} options={[{ value: "narration", label: __t("旁白") }, { value: "dialogue", label: __t("对白") }, { value: "action", label: __t("舞台说明") }]} onChange={(v) => setKind(i, v)} />
              {b.kind === "dialogue" ? <SelectCombo size="sm" ariaLabel={__t("第 ") + (i + 1) + __t(" 块角色")} value={b.characterId || ""} options={characters.map(c => ({ value: c.id, label: c.name + "（" + c.id + "）" }))} onChange={(v) => updateBlock(i, { characterId: v })} /> : <span className="te-hint">{b.kind === "narration" ? __t("旁白（无角色）") : __t("舞台说明（无角色）")}</span>}
              <span className="spacer"></span>
              <button className="btn sm ghost" type="button" disabled={i === 0} onClick={() => move(i, -1)} title={__t("上移")}>↑</button>
              <button className="btn sm ghost" type="button" disabled={i === draft.length - 1} onClick={() => move(i, 1)} title={__t("下移")}>↓</button>
              <button className="btn sm danger" type="button" onClick={() => setDraft(prev => prev.filter((_, j) => j !== i))}>{__t("删除")}</button>
            </div>
            <textarea aria-label={__t("第 ") + (i + 1) + __t(" 块正文")} value={b.text} onChange={(e) => updateBlock(i, { text: e.target.value })} rows={2}></textarea>
          </div>
        ))}
      </div>
      <div className="manage-actions"><button className="btn sm ghost" type="button" onClick={() => setDraft(prev => [...prev, { kind: "narration", text: "" }])}>{__t("＋ 添加舞台块")}</button></div>
      <div className="te-actions">
        <button className="btn sm primary" type="button" disabled={busy !== ""} onClick={() => void doSave(false)}>{busy === "save" ? __t("保存中…") : __t("保存正文")}</button>
        <button className="btn sm" type="button" disabled={busy !== "" || !canRecompute} title={canRecompute ? "" : (sceneDone ? __t("本场已结束，不能重算状态") : __t("只有最新回合支持重算状态"))} onClick={() => void doSave(true)}>{busy === "recompute" ? __t("重算中…") : __t("保存并重算状态")}</button>
        <button className="btn sm ghost" type="button" disabled={busy !== "" || !canRecompute} title={canRecompute ? "" : (sceneDone ? __t("本场已结束，不能重算状态") : __t("只有最新回合支持重算状态"))} onClick={() => void doRecompute()}>{__t("单独重算状态")}</button>
        <span className="te-hint">{canRecompute ? __t("「保存正文」只改文字，不改状态；「重算状态」重跑场记并追加新事件（旧事件保留在历史里）。") : (sceneDone ? __t("本场已结束：只能编辑正文 / 备选，不能重算状态。") : __t("只有最新回合支持重算状态；其它回合可编辑正文与备选。"))}</span>
      </div>
      <div className="te-swipe">
        <div className="rail-label"><span>{__t("swipe 备选")}</span><span>{swipes.length}</span></div>
        <div className="manage-actions"><button className="btn sm" type="button" disabled={busy !== ""} onClick={() => void genSwipe()}>{busy === "swipe" ? __t("生成备选中…") : __t("生成备选（LLM）")}</button><span className="te-hint">{__t("swipe 只生成另一种舞台演出备选，不改状态；采用后如需要请再重算状态。")}</span></div>
        {swipes.length ? swipes.map((s, i) => (
          <div className="te-swipe-item" key={i}><pre>{blocksText(s, nameMap)}</pre><button className="btn sm" type="button" disabled={busy !== ""} onClick={() => void applySwipe(i)}>{busy === "apply" + i ? __t("采用中…") : __t("采用为正文")}</button></div>
        )) : <div className="rail-empty">{__t("暂无备选。")}</div>}
      </div>
    </Dlg>
  );
}
export function ScriptsModal({ scripts, currentId, onSelect, onCreated, onClose, showToast }: { scripts: ScriptListItem[]; currentId: string; onSelect: (id: string) => void; onCreated: (id: string) => Promise<void> | void; onClose: () => void; showToast: (m: string) => void }) {
  const api = useApi();
  const [title, setTitle] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function create(template: "blank" | "demo") {
    setBusy(true); setError("");
    try { const r = await api.createScript(title.trim() || (template === "blank" ? __t("未命名剧本") : __t("演示剧本")), template); await onCreated(r.scriptId); showToast(template === "blank" ? __t("已新建空白剧本") : __t("已新建演示剧本")); onClose(); }
    catch (e) { setError(__t("新建失败：") + (e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Dlg title={__t("剧本库")} sub={__t("每一本剧本包含自己的章、场、人物表、地点、设定、线索、事实、回合与事件")} onClose={onClose} footer={<button className="btn ghost" type="button" onClick={onClose}>{__t("关闭")}</button>}>
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      {scripts.map(s => (
        <div className="script-item" key={s.id}>
          <div style={{ minWidth: 0, flex: 1 }}><div className="si-title">{s.title}</div><div className="si-sub">{__t("{0}章 · {1}场 · {2}", [s.chapterCount, s.sceneCount, s.premise || __t("（未写简介）")])}</div></div>
          <button className="btn sm" type="button" disabled={s.id === currentId} onClick={() => { onSelect(s.id); onClose(); }}>{s.id === currentId ? __t("当前") : __t("打开")}</button>
        </div>
      ))}
      <div className="manage-add" style={{ marginTop: "14px" }}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={__t("新剧本标题（可留空）")} aria-label={__t("新剧本标题")} />
        <button className="btn sm primary" type="button" disabled={busy} onClick={() => void create("blank")}>{__t("新建空白剧本")}</button>
        <button className="btn sm" type="button" disabled={busy} onClick={() => void create("demo")}>{__t("再建演示剧本")}</button>
      </div>
    </Dlg>
  );
}

function coverBytes(dataUrl: string): number { const i = dataUrl.indexOf(","); return i < 0 ? 0 : Math.floor((dataUrl.length - i - 1) * 3 / 4); }

/** 本机图片 → 封面 data URL：最长边压到 1600px，铺深色底转 JPEG（默认 0.85，超大时逐档降质）。 */
async function fileToCover(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error(__t("只支持 PNG / JPEG / WebP / GIF 图片"));
  if (file.size > 20 * 1024 * 1024) throw new Error(__t("图片过大（超过 20MB）"));
  const dataUrl = await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(new Error(__t("读取图片失败"))); fr.readAsDataURL(file); });
  const img = await new Promise<HTMLImageElement>((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error(__t("图片无法解码"))); im.src = dataUrl; });
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
  const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d"); if (!ctx) throw new Error(__t("浏览器不支持图片处理"));
  ctx.fillStyle = "#14121f"; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
  let out = canvas.toDataURL("image/jpeg", 0.85);
  for (const q of [0.72, 0.6, 0.5, 0.4]) { if (coverBytes(out) <= 1.9 * 1024 * 1024) break; out = canvas.toDataURL("image/jpeg", q); }
  if (coverBytes(out) > 2 * 1024 * 1024) throw new Error(__t("图片压缩后仍超过 2MB，请换一张更小的图片"));
  return out;
}

/** 从私有剧本包（.lspkg = ZIP）里读取封面 assets/cover.* 并转成 data URL；只扫描中央目录并只解压 manifest.json / 封面条目。 */
async function coverFromPackageFile(file: File): Promise<string> {
  if (file.size > 32 * 1024 * 1024) throw new Error(__t("文件过大（超过 32MB）"));
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > 32 * 1024 * 1024) throw new Error(__t("文件过大（超过 32MB）"));
  return readCoverFromPackageBytes(bytes);
}
function rv(row: HTMLElement | null, name: string): string {
  if (!row) return ""; const el = row.querySelector("[name=" + name + "]") as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
  return el ? String(el.value) : "";
}
function rc(row: HTMLElement | null, name: string): boolean {
  const el = row ? row.querySelector("[name=" + name + "]") as HTMLInputElement | null : null; return !!el && el.checked;
}
function clearRow(row: HTMLElement | null) { row?.querySelectorAll("input, textarea").forEach(el => { (el as HTMLInputElement | HTMLTextAreaElement).value = ""; }); }

export function ScriptEditorModal({ scriptId, snap, onClose, onReload, showToast }: { scriptId: string; snap: ScriptSnapshot; onClose: () => void; onReload: () => Promise<void> | void; showToast: (m: string) => void }) {
  const api = useApi();
  const tabBase = useId();
  const [tab, setTab] = useState<"script" | "chapters" | "scenes" | "director" | "characters" | "locations" | "lore" | "threads" | "facts">("script");
  const [cover, setCover] = useState(snap.script.cover || "");
  const [cardFormats, setCardFormats] = useState<Record<string, string>>({});
  const chapters = snap.chapters; const scenes = snap.scenes; const characters = snap.characters; const locations = snap.locations;
  const recapPlayerReady = !!snap.script.playerCharacterId && characters.some(c => c.id === snap.script.playerCharacterId);
  async function act(fn: () => Promise<unknown>, okMsg: string) {
    try { await fn(); await onReload(); showToast(okMsg); } catch (e) { showToast(__t("操作失败：") + (e as Error).message); }
  }
  async function uploadAtmo(kind: "chapter" | "scene" | "character", id: string, file: File, input?: HTMLInputElement) {
    try {
      const dataUrl = await fileToCover(file);
      if (kind === "chapter") await api.updateChapter(scriptId, id, { background: dataUrl });
      else if (kind === "scene") await api.updateScene(scriptId, id, { background: dataUrl });
      else await api.updateCharacter(scriptId, id, { avatar: dataUrl });
      await onReload(); showToast(kind === "character" ? __t("头像已更新") : __t("背景已更新"));
    } catch (e) { showToast(__t("上传失败：") + (e as Error).message); }
    finally { if (input) input.value = ""; }
  }
  function saveScript(row: HTMLElement | null) {
    const rules = rv(row, "rules").split("\n").map(s => s.trim()).filter(Boolean);
    const tags = rv(row, "tags").split(/[,，]/).map(s => s.trim()).filter(Boolean).slice(0, 20);
    void act(() => api.updateScript(scriptId, { title: rv(row, "title"), premise: rv(row, "premise"), intro: rv(row, "intro"), mode: rv(row, "mode"), style: rv(row, "style"), narratorTone: rv(row, "narratorTone"), rules, cover, playerCharacterId: rv(row, "playerCharacterId"), tags, suggestionsEnabled: rc(row, "suggestionsEnabled") }), __t("剧本信息已保存"));
  }
  function sceneCastFromRow(row: HTMLElement | null): string[] {
    const out: string[] = []; row?.querySelectorAll("input[data-cast]").forEach(el => { if ((el as HTMLInputElement).checked) out.push((el as HTMLInputElement).getAttribute("data-cast") || ""); });
    return out.filter(Boolean);
  }
  function saveScene(id: string, row: HTMLElement | null) {
    void act(() => api.updateScene(scriptId, id, { title: rv(row, "title"), chapterId: rv(row, "chapterId"), locationId: rv(row, "locationId"), time: rv(row, "time"), mood: rv(row, "mood"), goal: rv(row, "goal"), cast: sceneCastFromRow(row), ensemble: rv(row, "ensemble").split("\n").map(s => s.trim()).filter(Boolean) }), __t("场次已保存"));
  }
  function addScene(row: HTMLElement | null) {
    const title = (row ? row.querySelector("[name=newTitle]") as HTMLInputElement | null : null)?.value.trim() || "";
    const chapterId = (row ? row.querySelector("[name=newChapterId]") as HTMLSelectElement | null : null)?.value || (chapters[0]?.id || "");
    if (!title) { showToast(__t("需要新场次标题")); return; }
    if (!chapterId) { showToast(__t("请先创建一个章")); return; }
    void (async () => { try { await api.addScene(scriptId, { chapterId, title, locationId: locations[0]?.id || "" }); await onReload(); showToast(__t("已新增场次")); clearRow(row); } catch (e) { showToast(__t("新增失败：") + (e as Error).message); } })();
  }
  const ALL_TABS: (typeof tab)[] = ["script", "chapters", "scenes", "director", "characters", "locations", "lore", "threads", "facts"];
  const tabId = (id: typeof tab) => tabBase + "-tab-" + id;
  const panelId = (id: typeof tab) => tabBase + "-panel-" + id;
  function onTabKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>, id: typeof tab) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const idx = ALL_TABS.indexOf(id);
    const next = e.key === "ArrowRight" ? ALL_TABS[(idx + 1) % ALL_TABS.length]! : e.key === "ArrowLeft" ? ALL_TABS[(idx - 1 + ALL_TABS.length) % ALL_TABS.length]! : e.key === "Home" ? ALL_TABS[0]! : ALL_TABS[ALL_TABS.length - 1]!;
    setTab(next);
    const el = document.getElementById(tabId(next)); if (el) el.focus();
  }
  const tabBtn = (id: typeof tab, label: string) => <button key={id} id={tabId(id)} className="rail-tab" type="button" role="tab" aria-selected={tab === id} aria-controls={panelId(id)} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={(e) => onTabKeyDown(e, id)}>{label}</button>;
  return (
    <Dlg wide title={__t("剧本资料")} sub={__t("增删改章、场、地点、设定、线索、事实与剧本信息；所有修改即时落本机 SQLite。")} onClose={onClose} footer={<button className="btn ghost" type="button" onClick={onClose}>{__t("关闭")}</button>}>
      <div className="manage-tabs" role="tablist" aria-label={__t("剧本资料分区")}>{tabBtn("script", __t("剧本信息"))}{tabBtn("chapters", __t("章"))}{tabBtn("scenes", __t("场"))}{tabBtn("director", __t("动态导演"))}{tabBtn("characters", __t("人物"))}{tabBtn("locations", __t("地点"))}{tabBtn("lore", __t("设定"))}{tabBtn("threads", __t("线索"))}{tabBtn("facts", __t("事实"))}</div>

      {tab === "script" ? (
        <div className="manage-row" data-row role="tabpanel" id={panelId("script")} aria-labelledby={tabId("script")}><div className="manage-fields">
          <label className="mf-full">{__t("标题")}<input name="title" defaultValue={snap.script.title} /></label>
          <label className="mf-full">{__t("简介（卡片预览一句话）")}<input name="premise" defaultValue={snap.script.premise} /></label>
          <label className="mf-full">{__t("题材 / 基调标签（逗号分隔，显示在首页卡片）")}<input name="tags" defaultValue={(snap.script.tags || []).join("，")} /></label>
          <div className="mf-full" style={{ display: "flex", flexDirection: "column", gap: "4px" }}><span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>{__t("剧本介绍（Markdown）")}</span><textarea name="intro" defaultValue={snap.script.intro || ""} style={{ minHeight: "160px" }}></textarea><div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}><label className="btn sm" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center" }}><input type="file" accept=".md,.markdown,text/markdown,text/plain" style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e: ChangeEvent<HTMLInputElement>) => { const inputEl = e.currentTarget; const f = inputEl.files && inputEl.files[0]; if (!f) return; void (async () => { const text = await f.text(); const row = inputEl.closest(".manage-row") as HTMLElement | null; const ta = row ? row.querySelector("textarea[name=intro]") as HTMLTextAreaElement | null : null; if (ta) ta.value = text; showToast(__t("已载入 ") + f.name + __t("，点「保存剧本信息」生效")); })(); }} />{__t("载入 Markdown 文件…")}</label><span style={{ fontSize: "10px", color: "var(--text-muted)" }}>{__t("载入后显示在剧本首页介绍页；也支持直接粘贴/编辑")}</span></div></div>
          <div className="mf-full" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>{__t("首页封面图片（优先用图片，未设置则用渐变色块）")}</span>
            <div className={"cover-set-preview" + (cover ? " has-image" : "")}>{safeImageSrc(cover) ? <img src={safeImageSrc(cover)} alt={__t("首页封面预览")} /> : <span>{__t("渐变色块（默认）")}</span>}</div>
            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <label className="btn sm" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center" }}><input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-cover-file style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e: ChangeEvent<HTMLInputElement>) => { const inputEl = e.currentTarget; const f = inputEl.files && inputEl.files[0]; if (!f) return; void (async () => { try { const d = await fileToCover(f); setCover(d); showToast(__t("已选封面，点「保存剧本信息」生效")); } catch (er) { showToast(__t("封面加载失败：") + (er as Error).message); } inputEl.value = ""; })(); }} />{__t("选择本机图片…")}</label>
              <label className="btn sm" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center" }}><input type="file" accept=".lspkg,application/zip" data-cover-package style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e: ChangeEvent<HTMLInputElement>) => { const inputEl = e.currentTarget; const f = inputEl.files && inputEl.files[0]; if (!f) return; void (async () => { try { const d = await coverFromPackageFile(f); setCover(d); showToast(__t("已从剧本包读取封面，点「保存剧本信息」生效")); } catch (er) { showToast(__t("读取封面失败：") + (er as Error).message); } inputEl.value = ""; })(); }} />{__t("从剧本包读取封面…")}</label>
              {cover ? <button className="btn sm ghost" type="button" onClick={() => { setCover(""); showToast(__t("已移除封面，点「保存剧本信息」生效")); }}>{__t("移除封面")}</button> : null}
              <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>{__t("本机图片会压缩为 JPEG（≤2MB）；也可从 .lspkg 剧本包读取 assets/cover 作为封面")}</span>
            </div>
          </div>
          <label>{__t("文风")}<input name="style" defaultValue={snap.script.style} /></label>
          <label>{__t("旁白口吻")}<input name="narratorTone" defaultValue={snap.script.narratorTone} /></label>
          <div className="mf-full perf-templates" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>{__t("演出配置模板（一键套用文风与旁白口吻，再点「保存剧本信息」生效）")}</span>
            <div className="perf-template-row" style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {PERFORMANCE_TEMPLATES.map(t => <button key={t.id} className="btn sm ghost perf-template" type="button" title={__t(t.hint) + __t("｜文风：") + __t(t.style) + __t("｜旁白：") + __t(t.narratorTone)} aria-label={__t("套用演出模板：") + __t(t.label)} onClick={(e) => { const row = e.currentTarget.closest("[data-row]") as HTMLElement | null; if (!row) return; const inputs = Array.from(row.querySelectorAll("input")); const styleEl = inputs.find(x => x.getAttribute("name") === "style") as HTMLInputElement | undefined; const toneEl = inputs.find(x => x.getAttribute("name") === "narratorTone") as HTMLInputElement | undefined; if (styleEl) styleEl.value = __t(t.style); if (toneEl) toneEl.value = __t(t.narratorTone); showToast(__t("已套用演出模板：") + __t(t.label) + __t("（点「保存剧本信息」生效）")); }}>{__t(t.label)}</button>)}
            </div>
            <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>{__t("模板只填充「文风」与「旁白口吻」两个字段，不修改规则、人物或已有事件；保存后主演出提示词与后续回合采用新的演出口径。")}</span>
          </div>
          <label className="mf-full">{__t("剧本类型")}<SelectCombo name="mode" defaultValue={snap.script.mode === "immersive" ? "immersive" : "director"} options={[{ value: "director", label: __t("导演剧本（全知视角）") }, { value: "immersive", label: __t("沉浸剧本（以我的角色为中心）") }]} /></label>
          <div className="mf-full" style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: 1.6 }}>{__t("剧本类型用于剧本库标记与筛选（导演 / 沉浸）。沉浸剧本建议同时设置「我的角色」；动态章节导演草案在「动态导演」分区生成、编辑，确认后才落库。")}</div>
          <label className="mf-full">{__t("我的角色（只有你能扮演；AI 不会替 ta 说话或做决定）")}<SelectCombo name="playerCharacterId" defaultValue={snap.script.playerCharacterId || ""} options={[{ value: "", label: __t("不设置（只当导演或旁观）") }, ...snap.characters.map(c => ({ value: c.id, label: c.name + (c.tier === "bit" ? __t("（场次人物）") : "") }))]} /></label>
          <div className="mf-full" style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: 1.6 }}>{__t("选中后，说者行会显示「我 · 角色名」；该人物需在当前场出场才能发言（可在右栏人物表召回或加入本场）。主演出与场记不会替 ta 发言或决定 ta 的行动；历史回合不受影响。")}</div>
          <label className="check-row mf-full"><input type="checkbox" name="suggestionsEnabled" defaultChecked={snap.script.suggestionsEnabled !== false} /><span>{__t("启用本剧行动建议")}</span></label>
          <div className="mf-full" style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: 1.6 }}>{__t("关闭后本剧本每轮结束不再请求或显示「轮到你了 · 行动建议」；设置里的全局行动建议开关仍然有效；不影响已有回合与历史数据。")}</div>
          <label className="mf-full">{__t("硬规则（每行一条）")}<textarea name="rules" defaultValue={snap.script.rules.join("\n")}></textarea></label>
          <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => saveScript(e.currentTarget.closest("[data-row]") as HTMLElement)}>{__t("保存剧本信息")}</button></div>
        </div></div>
      ) : null}

      {tab === "director" ? <div role="tabpanel" id={panelId("director")} aria-labelledby={tabId("director")}><DirectorPanel scriptId={scriptId} snap={snap} onReload={onReload} showToast={showToast} /></div> : null}

      {tab === "characters" ? (<div role="tabpanel" id={panelId("characters")} aria-labelledby={tabId("characters")}>
        {characters.map(c => (
          <div className="manage-row" key={c.id}><div className="manage-fields">
            <div className="mf-full" style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              <span className="char-avatar" aria-hidden="true">{safeImageSrc(c.avatar) ? <img src={safeImageSrc(c.avatar)} alt="" /> : c.name.slice(0, 1)}</span>
              <strong style={{ color: "var(--text)" }}>{c.name}</strong>
              <span className="lore-meta">{c.tier}</span>
              <label className="btn sm" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center", position: "relative", flexDirection: "row" }}>{__t("上传头像 / 立绘")}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label={__t("上传头像：") + c.name} style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e) => { const f = e.target.files && e.target.files[0]; const inp = e.currentTarget; if (f) void uploadAtmo("character", c.id, f, inp); }} />
              </label>
              {c.avatar ? <button className="btn sm ghost" type="button" onClick={() => void act(() => api.updateCharacter(scriptId, c.id, { avatar: "" }), __t("头像已移除"))}>{__t("移除头像")}</button> : null}
              <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>{__t("png/jpeg/webp/gif，本机压缩为 JPEG（≤2MB）；显示在角色卡、对白头像与在场角色处。")}</span>
              {(() => { const privateNotes = String((c.profile as Record<string, unknown>).privateNotes || ""); return (
                <div className="mf-full" style={{ display: "flex", flexDirection: "column", gap: "4px", flexBasis: "100%" }}>
                  <label className="mf-full">{__t("人物秘密（仅作者 / 导演可见，我的视角不显示）")}<textarea name="privateNotes" defaultValue={privateNotes} aria-label={__t("人物秘密：") + c.name} rows={2}></textarea></label>
                  <div><button className="btn sm ghost" type="button" onClick={(e) => { const row = e.currentTarget.closest(".manage-row") as HTMLElement | null; const ta = row ? row.querySelector("textarea[name=privateNotes]") as HTMLTextAreaElement | null : null; const next = ta ? ta.value : ""; void act(() => api.updateCharacter(scriptId, c.id, { profile: { ...(c.profile as Record<string, unknown>), privateNotes: next } }), __t("人物秘密已保存")); }}>{__t("保存人物秘密")}</button></div>
                </div>
              ); })()}
              <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                <SelectCombo size="sm" ariaLabel={__t("角色卡导出格式：") + c.name} value={cardFormats[c.id] || "png"} options={[{ value: "png", label: __t("PNG 角色卡") }, { value: "charx", label: __t("CHARX 角色卡") }, { value: "json", label: "CCv3 JSON" }]} onChange={(v) => setCardFormats(prev => ({ ...prev, [c.id]: v }))} />
                <a className="btn sm" href={"/api/scripts/" + encodeURIComponent(scriptId) + "/characters/" + encodeURIComponent(c.id) + "/card?format=" + (cardFormats[c.id] || "png")} download aria-label={__t("导出角色卡：") + c.name}>{__t("导出角色卡")}</a>
              </span>
            </div>
          </div></div>
        ))}
      </div>) : null}
      {tab === "chapters" ? (<div role="tabpanel" id={panelId("chapters")} aria-labelledby={tabId("chapters")}>
        {chapters.map(ch => {
          const chapterScenes = scenes.filter(s => s.chapterId === ch.id);
          const chapterEnded = ch.state === "done" || (chapterScenes.length > 0 && chapterScenes.every(s => s.state === "done"));
          return (
          <div className="manage-row" data-row key={ch.id}><div className="manage-fields">
            <div className="mf-full director-origin">{__t("来源：{0}", [ch.origin === "generated" ? __t("草案生成（generated）") : __t("手动创建（manual）")])}</div>
            <label>{__t("章标题")}<input name="title" defaultValue={ch.title} /></label>
            <label>{__t("目标")}<input name="goal" defaultValue={ch.goal} /></label>
            <label className="mf-full">{__t("梗概")}<textarea name="synopsis" defaultValue={ch.synopsis}></textarea></label>
            <div className="mf-full atmo-field" data-atmo="chapter" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span>{__t("章幕背景（可选：内置素材或本机图片，≤2MB；无素材时保持现样式）")}</span>
              <div className="atmo-row">
                <div className={"atmo-preview" + (backgroundImageFor(ch.background) ? " has-image" : "")} style={backgroundImageFor(ch.background) ? { backgroundImage: backgroundImageFor(ch.background) } : undefined}>{!backgroundImageFor(ch.background) ? <span>{__t("默认")}</span> : null}</div>
                <SelectCombo size="sm" className="atmo-select" ariaLabel={__t("章幕背景预设")} value={ch.background && ch.background.startsWith("preset:") ? ch.background : ""} options={[{ value: "", label: __t("无背景 / 默认样式") }, ...BACKGROUND_PRESETS.map(p => ({ value: p.value, label: __t(p.label) }))]} onChange={(v) => { void act(() => api.updateChapter(scriptId, ch.id, { background: v }), v ? __t("章幕背景已设置") : __t("章幕背景已移除")); }} />
                <label className="btn sm" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center", position: "relative", flexDirection: "row" }}>{__t("上传图片")}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label={__t("上传章幕背景图片")} style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e) => { const f = e.target.files && e.target.files[0]; const inp = e.currentTarget; if (f) void uploadAtmo("chapter", ch.id, f, inp); }} />
                </label>
                {ch.background ? <button className="btn sm ghost" type="button" onClick={() => void act(() => api.updateChapter(scriptId, ch.id, { background: "" }), __t("章幕背景已移除"))}>{__t("移除背景")}</button> : null}
              </div>
            </div>
            <div className="mf-full recap-block" data-recap="chapter" style={{ fontSize: "11px", color: "var(--text-muted)", lineHeight: 1.6, display: "flex", flexDirection: "column", gap: "6px" }}>
              <span>{__t("第一人称回顾（你的角色视角，仅我的视角可见）{0}", [ch.recapMeta ? __t(" · 来源事件 #") + (ch.recapMeta.fromSeq ?? "?") + "–#" + (ch.recapMeta.toSeq ?? "?") : ""])}</span>
              {ch.recap ? <textarea key={"recap-" + ch.recap} name="recap" defaultValue={ch.recap} aria-label={__t("章末第一人称回顾内容")}></textarea> : <span style={{ color: "var(--text-muted)" }}>{!recapPlayerReady ? __t("（先在「剧本信息」设置「我的角色」）") : chapterEnded ? __t("（尚未生成；点「生成章末回顾」）") : __t("（章结束后可生成）")}</span>}
              <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                <button className="btn sm" type="button" disabled={!recapPlayerReady || !chapterEnded} title={!recapPlayerReady ? __t("需要先在「剧本信息」设置「我的角色」") : !chapterEnded ? __t("本章尚未结束") : ""} onClick={(e) => { const btn = e.currentTarget; btn.disabled = true; void (async () => { try { await api.generateChapterRecap(scriptId, ch.id); await onReload(); showToast(ch.recap ? __t("章末回顾已重新生成") : __t("章末回顾已生成")); } catch (er) { showToast(__t("生成章末回顾失败：") + (er as Error).message); } finally { btn.disabled = false; } })(); }}>{ch.recap ? __t("重新生成章末回顾") : __t("生成章末回顾")}</button>
                {ch.recap ? <button className="btn sm primary" type="button" onClick={(e) => { const row = e.currentTarget.closest("[data-row]") as HTMLElement; const text = rv(row, "recap").trim(); if (!text) { showToast(__t("回顾内容不能为空")); return; } void (async () => { try { await api.updateChapterRecap(scriptId, ch.id, text); await onReload(); showToast(__t("章末回顾已保存")); } catch (er) { showToast(__t("保存章末回顾失败：") + (er as Error).message); } })(); }}>{__t("保存回顾")}</button> : null}
              </div>
            </div>
            <div className="mf-full" style={{ fontSize: "11px", color: "var(--text-muted)", lineHeight: 1.6, display: "flex", flexDirection: "column", gap: "6px" }}>
              <span>{__t("摘要：{0}{1}", [ch.summary ? ch.summary : __t("（尚未生成）"), ch.summaryMeta ? __t(" · 来源事件 #") + (ch.summaryMeta.fromSeq ?? "?") + "–#" + (ch.summaryMeta.toSeq ?? "?") : ""])}</span>
              <div><button className="btn sm" type="button" onClick={(e) => { const btn = e.currentTarget; btn.disabled = true; void (async () => { try { await api.summarizeChapter(scriptId, ch.id); await onReload(); showToast(__t("章摘要已生成")); } catch (er) { showToast(__t("生成章摘要失败：") + (er as Error).message); } finally { btn.disabled = false; } })(); }}>{ch.summary ? __t("重新生成章摘要") : __t("生成章摘要")}</button></div>
            </div>
            <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => void act(() => api.updateChapter(scriptId, ch.id, { title: rv(e.currentTarget.closest("[data-row]") as HTMLElement, "title"), goal: rv(e.currentTarget.closest("[data-row]") as HTMLElement, "goal"), synopsis: rv(e.currentTarget.closest("[data-row]") as HTMLElement, "synopsis") }), __t("章已保存"))}>{__t("保存")}</button><button className="btn sm danger" type="button" onClick={(e) => { if (window.confirm(__t("删除章「") + ch.title + __t("」？（其下不能有场次）"))) void act(() => api.deleteChapter(scriptId, ch.id), __t("章已删除")); }}>{__t("删除")}</button></div>
          </div></div>
          ); })}
        <div className="manage-add"><input name="title" placeholder={__t("新章标题")} /><input name="goal" placeholder={__t("目标（可选）")} /><button className="btn sm" type="button" onClick={(e) => { const row = e.currentTarget.closest(".manage-add") as HTMLElement; const title = rv(row, "title").trim(); if (!title) { showToast(__t("需要章标题")); return; } void (async () => { try { await api.addChapter(scriptId, { title, goal: rv(row, "goal") }); await onReload(); showToast(__t("已新增章")); clearRow(row); } catch (er) { showToast(__t("新增失败：") + (er as Error).message); } })(); }}>{__t("新增章")}</button></div>
      </div>) : null}

      {tab === "scenes" ? (<div role="tabpanel" id={panelId("scenes")} aria-labelledby={tabId("scenes")}>
        {scenes.map(sc => {
          const sceneEnded = sc.state === "done";
          return (
          <div className="manage-row" data-row key={sc.id}><div className="manage-fields">
            <div className="mf-full director-origin">{__t("来源：{0}", [sc.origin === "generated" ? __t("草案生成（generated）") : __t("手动创建（manual）")])}</div>
            <label>{__t("场次标题")}<input name="title" defaultValue={sc.title} /></label>
            <label>{__t("所属章")}<SelectCombo name="chapterId" defaultValue={sc.chapterId} options={chapters.map(ch => ({ value: ch.id, label: ch.title }))} /></label>
            <label>{__t("地点")}<SelectCombo name="locationId" defaultValue={sc.locationId} options={locations.map(l => ({ value: l.id, label: l.name }))} /></label>
            <label>{__t("时间")}<input name="time" defaultValue={sc.time} /></label>
            <label>{__t("氛围")}<input name="mood" defaultValue={sc.mood} /></label>
            <label className="mf-full">{__t("目的")}<input name="goal" defaultValue={sc.goal} /></label>
            <div className="mf-full"><span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>{__t("初始在场角色")}</span><div className="cast-checks">{characters.map(c => <label key={c.id}><input type="checkbox" data-cast={c.id} defaultChecked={sc.cast.includes(c.id)} />{c.name}</label>)}</div></div>
            <label className="mf-full">{__t("群像（非角色，每行一条）")}<textarea name="ensemble" defaultValue={(sc.ensemble || []).join("\n")}></textarea></label>
            <div className="mf-full atmo-field" data-atmo="scene" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span>{__t("场头背景（可选：内置素材或本机图片，≤2MB；无素材时保持现样式）")}</span>
              <div className="atmo-row">
                <div className={"atmo-preview" + (backgroundImageFor(sc.background) ? " has-image" : "")} style={backgroundImageFor(sc.background) ? { backgroundImage: backgroundImageFor(sc.background) } : undefined}>{!backgroundImageFor(sc.background) ? <span>{__t("默认")}</span> : null}</div>
                <SelectCombo size="sm" className="atmo-select" ariaLabel={__t("场头背景预设")} value={sc.background && sc.background.startsWith("preset:") ? sc.background : ""} options={[{ value: "", label: __t("无背景 / 默认样式") }, ...BACKGROUND_PRESETS.map(p => ({ value: p.value, label: __t(p.label) }))]} onChange={(v) => { void act(() => api.updateScene(scriptId, sc.id, { background: v }), v ? __t("场头背景已设置") : __t("场头背景已移除")); }} />
                <label className="btn sm" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center", position: "relative", flexDirection: "row" }}>{__t("上传图片")}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label={__t("上传场头背景图片")} style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e) => { const f = e.target.files && e.target.files[0]; const inp = e.currentTarget; if (f) void uploadAtmo("scene", sc.id, f, inp); }} />
                </label>
                {sc.background ? <button className="btn sm ghost" type="button" onClick={() => void act(() => api.updateScene(scriptId, sc.id, { background: "" }), __t("场头背景已移除"))}>{__t("移除背景")}</button> : null}
              </div>
              <label style={{ margin: 0, flexDirection: "row", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>{__t("环境音（内置合成，无外链，默认关，一键静音）")}<SelectCombo size="sm" className="atmo-select" ariaLabel={__t("场次环境音")} value={sc.ambient || ""} options={[{ value: "", label: __t("无环境音（默认关）") }, ...AMBIENT_PRESETS.map(p => ({ value: p.id, label: __t(p.label) }))]} onChange={(v) => { void act(() => api.updateScene(scriptId, sc.id, { ambient: v }), v ? __t("环境音已设置") : __t("环境音已关闭")); }} />
              </label>
            </div>
            <div className="mf-full recap-block" data-recap="scene" style={{ fontSize: "11px", color: "var(--text-muted)", lineHeight: 1.6, display: "flex", flexDirection: "column", gap: "6px" }}>
              <span>{__t("第一人称回顾（你的角色视角，仅我的视角可见）{0}", [sc.recapMeta ? __t(" · 来源事件 #") + (sc.recapMeta.fromSeq ?? "?") + "–#" + (sc.recapMeta.toSeq ?? "?") : ""])}</span>
              {sc.recap ? <textarea key={"recap-" + sc.recap} name="recap" defaultValue={sc.recap} aria-label={__t("场末第一人称回顾内容")}></textarea> : <span style={{ color: "var(--text-muted)" }}>{!recapPlayerReady ? __t("（先在「剧本信息」设置「我的角色」）") : sceneEnded ? __t("（尚未生成；点「生成场末回顾」）") : __t("（本场结束后可生成）")}</span>}
              <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                <button className="btn sm" type="button" disabled={!recapPlayerReady || !sceneEnded} title={!recapPlayerReady ? __t("需要先在「剧本信息」设置「我的角色」") : !sceneEnded ? __t("本场尚未结束") : ""} onClick={(e) => { const btn = e.currentTarget; btn.disabled = true; void (async () => { try { await api.generateSceneRecap(scriptId, sc.id); await onReload(); showToast(sc.recap ? __t("场末回顾已重新生成") : __t("场末回顾已生成")); } catch (er) { showToast(__t("生成场末回顾失败：") + (er as Error).message); } finally { btn.disabled = false; } })(); }}>{sc.recap ? __t("重新生成场末回顾") : __t("生成场末回顾")}</button>
                {sc.recap ? <button className="btn sm primary" type="button" onClick={(e) => { const row = e.currentTarget.closest("[data-row]") as HTMLElement; const text = rv(row, "recap").trim(); if (!text) { showToast(__t("回顾内容不能为空")); return; } void (async () => { try { await api.updateSceneRecap(scriptId, sc.id, text); await onReload(); showToast(__t("场末回顾已保存")); } catch (er) { showToast(__t("保存场末回顾失败：") + (er as Error).message); } })(); }}>{__t("保存回顾")}</button> : null}
              </div>
            </div>
            <div className="mf-full" style={{ fontSize: "11px", color: "var(--text-muted)", lineHeight: 1.6, display: "flex", flexDirection: "column", gap: "6px" }}>
              <span>{__t("摘要：{0}{1}", [sc.summary ? sc.summary : __t("（尚未生成）"), sc.summaryMeta ? __t(" · 来源事件 #") + (sc.summaryMeta.fromSeq ?? "?") + "–#" + (sc.summaryMeta.toSeq ?? "?") : ""])}</span>
              <div><button className="btn sm" type="button" onClick={(e) => { const btn = e.currentTarget; btn.disabled = true; void (async () => { try { await api.summarizeScene(scriptId, sc.id); await onReload(); showToast(__t("场摘要已生成")); } catch (er) { showToast(__t("生成场摘要失败：") + (er as Error).message); } finally { btn.disabled = false; } })(); }}>{sc.summary ? __t("重新生成场摘要") : __t("生成场摘要")}</button></div>
            </div>
            <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => saveScene(sc.id, e.currentTarget.closest("[data-row]") as HTMLElement)}>{__t("保存")}</button><button className="btn sm danger" type="button" onClick={() => { if (window.confirm(__t("删除场次「") + sc.title + __t("」？（已有回合的场次不能删除）"))) void act(() => api.deleteScene(scriptId, sc.id), __t("场次已删除")); }}>{__t("删除")}</button></div>
          </div></div>
          ); })}
        <div className="manage-add"><input name="newTitle" placeholder={__t("新场次标题")} /><SelectCombo size="sm" name="newChapterId" defaultValue={chapters[0]?.id || ""} options={chapters.map(ch => ({ value: ch.id, label: ch.title }))} /><button className="btn sm" type="button" onClick={(e) => addScene(e.currentTarget.closest(".manage-add") as HTMLElement)}>{__t("新增场次")}</button></div>
      </div>) : null}

      {tab === "locations" ? (<div role="tabpanel" id={panelId("locations")} aria-labelledby={tabId("locations")}>
        {locations.map(l => (
          <div className="manage-row" data-row key={l.id}><div className="manage-fields">
            <label>{__t("名称")}<input name="name" defaultValue={l.name} /></label>
            <label className="mf-full">{__t("描述")}<textarea name="description" defaultValue={l.description}></textarea></label>
            <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => void act(() => api.updateLocation(scriptId, l.id, { name: rv(e.currentTarget.closest("[data-row]") as HTMLElement, "name"), description: rv(e.currentTarget.closest("[data-row]") as HTMLElement, "description") }), __t("地点已保存"))}>{__t("保存")}</button></div>
          </div></div>
        ))}
        <div className="manage-add"><input name="name" placeholder={__t("新地点名称")} /><input name="description" placeholder={__t("描述（可选）")} /><button className="btn sm" type="button" onClick={(e) => { const row = e.currentTarget.closest(".manage-add") as HTMLElement; const name = rv(row, "name").trim(); if (!name) { showToast(__t("需要地点名称")); return; } void (async () => { try { await api.addLocation(scriptId, { name, description: rv(row, "description") }); await onReload(); showToast(__t("已新增地点")); clearRow(row); } catch (er) { showToast(__t("新增失败：") + (er as Error).message); } })(); }}>{__t("新增地点")}</button></div>
      </div>) : null}

      {tab === "lore" ? (<div role="tabpanel" id={panelId("lore")} aria-labelledby={tabId("lore")}>
        {snap.lore.map(l => (
          <div className="manage-row" data-row key={l.id}><div className="manage-fields">
            <label>{__t("标题")}<input name="title" defaultValue={l.title} /></label>
            <label>{__t("关键词（逗号分隔）")}<input name="keys" defaultValue={l.keys.join(", ")} /></label>
            <label className="mf-full">{__t("内容")}<textarea name="content" defaultValue={l.content}></textarea></label>
            <label style={{ flexDirection: "row", alignItems: "center", gap: "6px", gridColumn: "1 / -1" }}><input type="checkbox" name="constant" defaultChecked={l.constant} style={{ width: "auto" }} /><span>{__t("常驻（每轮必带）")}</span></label>
            <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => { const row = e.currentTarget.closest("[data-row]") as HTMLElement; void act(() => api.updateLore(scriptId, l.id, { title: rv(row, "title"), content: rv(row, "content"), keys: rv(row, "keys").split(/[,，]/).map(x => x.trim()).filter(Boolean), constant: rc(row, "constant") }), __t("设定已保存")); }}>{__t("保存")}</button><button className="btn sm danger" type="button" onClick={() => { if (window.confirm(__t("删除设定「") + l.title + "」？")) void act(() => api.deleteLore(scriptId, l.id), __t("设定已删除")); }}>{__t("删除")}</button></div>
          </div></div>
        ))}
        <div className="manage-add"><input name="title" placeholder={__t("设定标题")} /><input name="keys" placeholder={__t("关键词（逗号分隔）")} /><input name="content" placeholder={__t("设定内容")} /><button className="btn sm" type="button" onClick={(e) => { const row = e.currentTarget.closest(".manage-add") as HTMLElement; const title = rv(row, "title").trim(); const content = rv(row, "content").trim(); if (!title || !content) { showToast(__t("需要标题与内容")); return; } void (async () => { try { await api.addLore(scriptId, { title, content, keys: rv(row, "keys") }); await onReload(); showToast(__t("已新增设定")); clearRow(row); } catch (er) { showToast(__t("新增失败：") + (er as Error).message); } })(); }}>{__t("新增设定")}</button></div>
      </div>) : null}

      {tab === "threads" ? (<div role="tabpanel" id={panelId("threads")} aria-labelledby={tabId("threads")}>
        {snap.threads.map(t => (
          <div className="manage-row" data-row key={t.id}><div className="manage-fields">
            <label>{__t("线索标题")}<input name="title" defaultValue={t.title} /></label>
            <label>{__t("状态")}<SelectCombo name="status" defaultValue={t.status} options={[{ value: "open", label: __t("open · 进行中") }, { value: "advanced", label: __t("advanced · 已推进") }, { value: "resolved", label: __t("resolved · 已解决") }, { value: "abandoned", label: __t("abandoned · 放弃") }]} /></label>
            <label className="mf-full">{__t("备注")}<textarea name="note" defaultValue={t.note}></textarea></label>
            <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => { const row = e.currentTarget.closest("[data-row]") as HTMLElement; void act(() => api.updateThread(scriptId, t.id, { title: rv(row, "title"), status: rv(row, "status"), note: rv(row, "note") }), __t("线索已保存")); }}>{__t("保存")}</button></div>
          </div></div>
        ))}
        <div className="manage-add"><input name="title" placeholder={__t("新线索标题")} /><input name="note" placeholder={__t("备注（可选）")} /><button className="btn sm" type="button" onClick={(e) => { const row = e.currentTarget.closest(".manage-add") as HTMLElement; const title = rv(row, "title").trim(); if (!title) { showToast(__t("需要线索标题")); return; } void (async () => { try { await api.addThread(scriptId, { title, note: rv(row, "note") }); await onReload(); showToast(__t("已新增线索")); clearRow(row); } catch (er) { showToast(__t("新增失败：") + (er as Error).message); } })(); }}>{__t("新增线索")}</button></div>
      </div>) : null}

      {tab === "facts" ? (<div role="tabpanel" id={panelId("facts")} aria-labelledby={tabId("facts")}>
        {snap.facts.map(f => (
          <div className="manage-row" data-row key={f.id}><div className="manage-fields">
            <label className="mf-full">{__t("事实内容")}<input name="content" defaultValue={f.content} /></label>
            <label>{__t("确定性（0..1）")}<input name="certainty" type="number" step="0.1" min="0" max="1" defaultValue={String(f.certainty)} /></label>
            <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => { const row = e.currentTarget.closest("[data-row]") as HTMLElement; void act(() => api.updateFact(scriptId, f.id, { content: rv(row, "content"), certainty: Number(rv(row, "certainty")) }), __t("事实已保存")); }}>{__t("保存")}</button></div>
          </div></div>
        ))}
        <div className="manage-add"><input name="content" placeholder={__t("新事实内容")} /><button className="btn sm" type="button" onClick={(e) => { const row = e.currentTarget.closest(".manage-add") as HTMLElement; const content = rv(row, "content").trim(); if (!content) { showToast(__t("需要事实内容")); return; } void (async () => { try { await api.addFact(scriptId, { content }); await onReload(); showToast(__t("已新增事实")); clearRow(row); } catch (er) { showToast(__t("新增失败：") + (er as Error).message); } })(); }}>{__t("新增事实")}</button></div>
      </div>) : null}
    </Dlg>
  );
}

