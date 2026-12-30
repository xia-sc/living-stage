// M1 收尾的管理类弹层：新增人物、结束本场人物确认、重生成上回合、事件日志、剧本库。
import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";
import { unzipSync, strFromU8 } from "fflate";
import { api } from "./api.ts";
import { AMBIENT_PRESETS, BACKGROUND_PRESETS, backgroundImageFor } from "./atmosphere.ts";
import { DirectorPanel } from "./director-panel.tsx";
import { PERFORMANCE_TEMPLATES } from "./polish.ts";
import type { BranchInfo, RunTurnResult, SceneSnapshot, ScriptListItem, ScriptSnapshot, StageBlock, TurnSnapshot, UserPersona } from "./types.ts";

function Ico({ name, sm }: { name: string; sm?: boolean }) {
  return <svg className={"icon" + (sm ? " sm" : "")} aria-hidden="true"><use href={"#i-" + name} /></svg>;
}

function Dlg({ title, sub, wide, onClose, footer, children }: { title: string; sub?: string; wide?: boolean; onClose: () => void; footer?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (typeof d.showModal === "function" && !d.open) d.showModal(); return () => { if (d.open) d.close(); }; }, []);
  return (
    <dialog ref={ref} className={"modal" + (wide ? " wide" : "")} aria-labelledby="mng-title"
      onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="modal-head"><div><h2 className="modal-title" id="mng-title">{title}</h2>{sub ? <p className="modal-sub">{sub}</p> : null}</div>
        <button className="iconbtn" type="button" aria-label="关闭" onClick={onClose}><Ico name="x" /></button></div>
      <div className="modal-body">{children}</div>
      {footer ? <div className="modal-foot">{footer}</div> : null}
    </dialog>
  );
}

export function AddCharacterModal({ scriptId, scene, onClose, onSaved, showToast }: { scriptId: string; scene: SceneSnapshot | null; onClose: () => void; onSaved: () => Promise<void> | void; showToast: (m: string) => void }) {
  const [name, setName] = useState(""); const [role, setRole] = useState(""); const [tier, setTier] = useState("bit"); const [purpose, setPurpose] = useState("");
  const [addToScene, setAddToScene] = useState(true); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function submit() {
    if (!name.trim()) { setError("需要人物名"); return; } setBusy(true); setError("");
    try { await api.addCharacter(scriptId, { name: name.trim(), role, tier, purpose, sceneId: scene?.id, addToScene }); await onSaved(); showToast("已新增 " + name.trim()); onClose(); }
    catch (e) { setError("新增失败：" + (e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Dlg title="新增人物" sub="默认场次人物（bit）会加入本场并在场末确认归档或提升；也可直接建为章节/常驻/主演" onClose={onClose}
      footer={<><button className="btn ghost" type="button" onClick={onClose}>取消</button><button className="btn primary" type="button" disabled={busy} onClick={() => void submit()}>{busy ? "新增中…" : "新增人物"}</button></>}>
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      <div className="manage-fields">
        <label>人物名<input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：老周、酒保" /></label>
        <label>身份 / 职业<input value={role} onChange={(e) => setRole(e.target.value)} placeholder="如：码头更夫" /></label>
        <label>层级<select value={tier} onChange={(e) => setTier(e.target.value)}><option value="bit">场次人物（默认）</option><option value="arc">章节人物</option><option value="recurring">常驻</option><option value="lead">主演</option></select></label>
        <label>一句话目的<input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="可选" /></label>
        <label className="mf-full" style={{ flexDirection: "row", alignItems: "center", gap: "6px" }}><input type="checkbox" checked={addToScene} onChange={(e) => setAddToScene(e.target.checked)} style={{ width: "auto" }} /><span>创建后加入当前场次（{scene ? scene.title : "无场次"}）</span></label>
      </div>
    </Dlg>
  );
}

export function EndSceneModal({ scriptId, sceneId, sceneTitle, onClose, onDone, showToast }: { scriptId: string; sceneId: string; sceneTitle: string; onClose: () => void; onDone: () => Promise<void> | void; showToast: (m: string) => void }) {
  const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [candidates, setCandidates] = useState<any[]>([]);
  const [choices, setChoices] = useState<Record<string, "promote" | "archive">>({}); const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.endPreview(scriptId, sceneId).then((r) => { setCandidates(r.candidates || []); const next: Record<string, "promote" | "archive"> = {}; for (const c of r.candidates || []) next[c.id] = c.suggestion === "promote" ? "promote" : "archive"; setChoices(next); setLoading(false); })
      .catch((e: Error) => { setError("读取场末人物失败：" + e.message); setLoading(false); });
  }, [scriptId, sceneId]);
  async function confirm() {
    setBusy(true); setError("");
    try {
      const decisions = candidates.map(c => ({ characterId: c.id, action: choices[c.id] || "archive" }));
      const r = await api.endScene(scriptId, sceneId, decisions);
      await onDone();
      const promoted = r.resolved.filter((x: any) => x.action === "promote").map((x: any) => x.name);
      const archived = r.resolved.filter((x: any) => x.action === "archive").map((x: any) => x.name);
      showToast("本场已结束" + (promoted.length ? " · 提升：" + promoted.join("、") : "") + (archived.length ? " · 归档：" + archived.join("、") : ""));
      onClose();
    } catch (e) { setError("结束本场失败：" + (e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Dlg wide title="结束本场 · 人物确认" sub={"“" + sceneTitle + "” · 场末由你确认新具名场次人物的去向（模型只给建议）"} onClose={onClose}
      footer={<><button className="btn ghost" type="button" onClick={onClose}>取消</button><button className="btn primary" type="button" disabled={loading || busy} onClick={() => void confirm()}>{busy ? "结束中…" : "确认结束本场"}</button></>}>
      {loading ? <div className="boot"><span className="spinner" aria-hidden="true"></span>读取场末人物…</div> : null}
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      {!loading && candidates.length === 0 ? <div className="insp-note">本场没有新引入的场次人物（场次人物）。确认后本场标记为「已结束」，之后不能再发送回合。</div> : null}
      {candidates.map(c => (
        <div className="cand-row" key={c.id}>
          <div className="cand-head"><span className="char-avatar" aria-hidden="true" style={{ width: "24px", height: "24px", fontSize: "11px" }}>{String(c.name || "?").slice(0, 1)}</span><strong style={{ fontFamily: "var(--font-serif)", fontSize: "14px" }}>{c.name}</strong><span className="tier-tag bit">场次</span><span className="pill plain" style={{ fontSize: "10px" }}>{c.role || "临时人物"}</span><span className="pill gold" style={{ fontSize: "10px" }}>建议：{c.suggestion === "promote" ? "提升为章节人物" : "保持场次并归档"}</span></div>
          <div className="cand-desc">{c.purpose || "（没有一句话目的）"}{c.goals?.length ? " · 目标：" + c.goals.join("、") : ""}{c.knows?.length ? " · 已知：" + c.knows.length + " 条事实" : ""}</div>
          <div className="cand-actions">
            <button className="btn sm" type="button" aria-pressed={choices[c.id] === "promote"} onClick={() => setChoices(prev => ({ ...prev, [c.id]: "promote" }))}>提升为章节人物</button>
            <button className="btn sm" type="button" aria-pressed={choices[c.id] === "archive"} onClick={() => setChoices(prev => ({ ...prev, [c.id]: "archive" }))}>保持场次并归档</button>
          </div>
        </div>
      ))}
    </Dlg>
  );
}

export function RegenerateModal({ scriptId, turn, scene, onClose, onDone, showToast }: { scriptId: string; turn: TurnSnapshot; scene: SceneSnapshot | null; onClose: () => void; onDone: (result: RunTurnResult) => Promise<void> | void; showToast: (m: string) => void }) {
  const [input, setInput] = useState(turn.input); const [speaker, setSpeaker] = useState(turn.speaker); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const opts = [{ id: "director", label: "导演指令" }, { id: "narrator", label: "旁白" }, ...(scene?.cast || []).map(id => ({ id, label: "角色 " + id }))];
  async function confirm() {
    if (!input.trim()) { setError("输入不能为空"); return; } setBusy(true); setError("");
    try { const res = await api.retryTurn(scriptId, turn.id, { input: input.trim(), speaker }); await onDone(res); showToast(res.status === "ok" ? "已重生成上回合并重算状态" : "重生成完成，但本轮未通过校验"); onClose(); }
    catch (e) { setError("重生成失败：" + (e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Dlg title="重生成上回合" sub="先撤销该回合写入的状态事件，再用相同或修改后的输入重跑主演出与场记；旧回合标记为已替换，历史只追加。" onClose={onClose}
      footer={<><button className="btn ghost" type="button" onClick={onClose}>取消</button><button className="btn primary" type="button" disabled={busy} onClick={() => void confirm()}>{busy ? "主演出与场记生成中…（约几十秒）" : "重生成"}</button></>}>
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      <div className="field"><label htmlFor="regen-input">本轮输入（可修改）</label><textarea id="regen-input" className="input" style={{ height: "86px", padding: "8px 10px", lineHeight: 1.6 }} value={input} onChange={(e) => setInput(e.target.value)}></textarea></div>
      <div className="field"><label htmlFor="regen-speaker">说者</label><select id="regen-speaker" className="input" value={speaker} onChange={(e) => setSpeaker(e.target.value)}>{opts.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select></div>
    </Dlg>
  );
}

export function EventsPanel({ scriptId }: { scriptId: string }) {
  const [events, setEvents] = useState<any[] | null>(null); const [error, setError] = useState("");
  useEffect(() => { api.events(scriptId).then(r => setEvents(r.events)).catch((e: Error) => setError(e.message)); }, [scriptId]);
  if (error) return <div className="error-banner" role="alert">读取事件失败：{error}</div>;
  if (!events) return <div className="rail-empty">读取事件日志…</div>;
  const list = [...events].sort((a, b) => b.seq - a.seq);
  return (
    <div>
      <div className="insp-note" style={{ marginBottom: "10px" }}>事件只追加：回合操作（model）与你的撤销/编辑（user/system）都会出现在这里；模型回合的 diff 通过每条回合上的「状态变化」进入。</div>
      {list.length === 0 ? <div className="rail-empty">尚无事件。</div> : list.map(ev => (
        <div className="ev-row" key={ev.seq}>
          <div className="ev-head"><span className="seq">#{ev.seq}</span><span className="pill plain" style={{ fontSize: "10px" }}>{ev.source}</span><span style={{ color: "var(--text-muted)", fontSize: "10.5px" }}>{ev.turnId ? "回合 " + ev.turnId.split("-").slice(-1)[0] : "非回合"} · {(() => { try { return new Date(ev.createdAt).toLocaleString("zh-CN", { hour12: false }); } catch { return ev.createdAt; } })()}</span></div>
          {(ev.operations || []).length === 0 ? <div className="ev-ops">（无状态操作）</div> : (ev.operations || []).map((o: any, i: number) => <div className="ev-ops" key={i}>· {o.op?.op || o.op?.kind || "op"}{o.op?.characterId ? " 「" + o.op.characterId + "」" : o.op?.threadId ? " 「" + o.op.threadId + "」" : o.op?.factId ? " 「" + o.op.factId + "」" : ""}{o.evidence ? " · 证据：" + String(o.evidence).slice(0, 60) : ""}</div>)}
        </div>
      ))}
    </div>
  );
}

const OP_MINI: Record<string, string> = { setMood: "情绪", move: "位置", setAliveStatus: "状态", learnFact: "得知事实", forgetFact: "遗忘事实", addFact: "新增事实", removeFact: "删除事实", addGoal: "新增目标", removeGoal: "移除目标", addCondition: "状况", removeCondition: "解除状况", addItem: "物品", removeItem: "移除物品", setRelationship: "关系", advanceThread: "线索", addThread: "新增线索", removeThread: "删除线索", addLocation: "地点", introduceCharacter: "引入人物" };
function eventOpsText(ev: any): string {
  const ops = ev.operations || []; if (!ops.length) return "（无状态操作）";
  return ops.map((o: any) => { const d = o.op || {}; const lbl = OP_MINI[d.op] || d.op || "op"; const who = d.characterId ? "「" + d.characterId + "」" : ""; const what = d.mood || d.goal || d.item || d.condition || d.content || d.stance || d.status || d.note || d.name || d.locationId || ""; return lbl + who + (what ? "：" + String(what).slice(0, 28) : ""); }).join("；");
}

/** M2-2 分支与回放：分支切换 / 新建；事件时间线 + 任意序号状态预览；回退（追加 system 逆操作）或从该序号建分支。 */
export function BranchReplayModal({ scriptId, currentBranchId, branches, mainBranchId, characters, locations, onClose, onSelectBranch, onChanged, showToast }: {
  scriptId: string; currentBranchId: string; branches: BranchInfo[]; mainBranchId: string;
  characters: { id: string; name: string }[]; locations: { id: string; name: string }[];
  onClose: () => void; onSelectBranch: (branchId: string) => Promise<void> | void; onChanged: () => Promise<void> | void; showToast: (m: string) => void;
}) {
  const [events, setEvents] = useState<any[] | null>(null);
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const [preview, setPreview] = useState<any | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const loadEvents = async () => { setEvents(null); setError(""); try { const r = await api.events(scriptId); setEvents(r.events || []); setPreview(null); setSelectedSeq(null); } catch (e) { setError("读取事件失败：" + (e as Error).message); } };
  useEffect(() => { void loadEvents(); }, [scriptId, currentBranchId]);
  const list = [...(events || [])].sort((a, b) => Number(b.seq) - Number(a.seq));
  const latestSeq = events && events.length ? Math.max(...events.map((e: any) => Number(e.seq) || 0)) : 0;
  const currentBranch = branches.find(b => b.id === currentBranchId);
  async function pick(seq: number) { setSelectedSeq(seq); setError(""); try { const r = await api.replay(scriptId, seq); setPreview(r); } catch (e) { setError("回放预览失败：" + (e as Error).message); } }
  async function createBranch(fromSeq: number) {
    setBusy("create"); setError("");
    try { const r = await api.createBranch(scriptId, { name: name.trim() || undefined, fromSeq }); showToast("已创建分支「" + r.branch.name + "」，准备切换"); await onSelectBranch(r.branch.id); }
    catch (e) { setError("创建分支失败：" + (e as Error).message); } finally { setBusy(""); }
  }
  async function doRollback(seq: number) {
    if (!window.confirm("回退到事件序号 #" + seq + "？将以逆操作追加一条 system 事件（历史保留），当前状态回到该序号投影。")) return;
    setBusy("rollback"); setError("");
    try { await api.rollbackTo(scriptId, seq); await onChanged(); await loadEvents(); showToast("已回退到 #" + seq + "（历史保留）"); }
    catch (e) { setError("回退失败：" + (e as Error).message); } finally { setBusy(""); }
  }
  const locName = (id: string) => locations.find(l => l.id === id)?.name || id || "未知";
  return (
    <Dlg wide title="分支与回放" sub="事件流只追加不删；回退写成 system 逆操作。分支从指定序号的状态基线分叉，之后事件 / 回合互相独立；章节、场次等静态资料与场次结束状态为剧本级共享。" onClose={onClose} footer={<button className="btn ghost" type="button" onClick={onClose}>关闭</button>}>
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      <div className="br-branch-row" role="group" aria-label="分支切换">
        {branches.map(b => (
          <button key={b.id} className={"btn sm" + (b.id === currentBranchId ? " primary" : " ghost")} type="button" disabled={b.id === currentBranchId || busy !== ""} onClick={() => void onSelectBranch(b.id)}>
            {b.id === mainBranchId ? "主线" : b.name}{b.id === currentBranchId ? " · 当前" : ""}{b.id !== mainBranchId ? "（从 #" + b.fromSeq + " 分出）" : ""}
          </button>
        ))}
      </div>
      <div className="br-create">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="新分支名（可选）" aria-label="新分支名" />
        <button className="btn sm" type="button" disabled={busy !== ""} onClick={() => void createBranch(latestSeq)} title={latestSeq ? "从当前分支最新事件序号 #" + latestSeq + " 分叉" : "当前分支还没有事件，从初始状态基线分叉"}>{busy === "create" ? "创建中…" : "从当前尾部建分支"}</button>
        <span className="te-hint">当前：{currentBranchId === mainBranchId ? "主线" : (currentBranch?.name || "分支")}{currentBranch ? "（起点 #" + currentBranch.fromSeq + "）" : ""}</span>
      </div>
      <div className="br-events">
        <div className="rail-label"><span>事件回放（点击预览该序号状态）</span><span>{events ? events.length : "…"} 条</span></div>
        {!events ? <div className="rail-empty">读取事件中…</div> : list.length === 0 ? <div className="rail-empty">当前分支尚无事件。</div> : list.map(ev => (
          <button key={ev.seq} className={"br-ev" + (selectedSeq === ev.seq ? " active" : "")} type="button" data-seq={ev.seq} onClick={() => void pick(Number(ev.seq))}>
            <span className="br-ev-head"><span className="seq">#{ev.seq}</span><span className="pill plain" style={{ fontSize: "10px" }}>{ev.source}</span>{ev.turnId ? <span>回合 {String(ev.turnId).slice(-6)}</span> : <span>非回合事件</span>}<span>{String(ev.createdAt || "").replace("T", " ").slice(0, 19)}</span></span>
            <span className="br-ev-ops">{eventOpsText(ev)}</span>
          </button>
        ))}
      </div>
      {selectedSeq === null ? <div className="insp-note">点击上方任一事件，预览「该序号时」的活状态，并可从该序号建分支或回退；也可以在顶部输入名字从当前尾部建分支。</div> : (
        <div className="br-preview">
          {!preview ? <div className="rail-empty">读取回放状态…</div> : <>
            <div className="br-preview-title">事件 #{preview.seq} 时的状态投影 <span>（此前 {preview.eventCount} 条事件）</span></div>
            <div className="br-chars">{characters.map(c => { const st = preview.state?.characters?.[c.id]; if (!st) return null; return <div className="br-char" key={c.id}><strong>{c.name}</strong><span>{st.aliveStatus} · {st.mood || "—"} · @{locName(st.locationId)}</span></div>; })}</div>
            <div className="br-facts">事实 {Object.keys(preview.state?.facts || {}).length} 条 · 线索 {Object.keys(preview.state?.threads || {}).length} 条</div>
            <div className="br-actions">
              <button className="btn sm" type="button" disabled={busy !== ""} onClick={() => void createBranch(selectedSeq)}>从此序号建分支</button>
              <button className="btn sm ghost" type="button" disabled={busy !== ""} onClick={() => void doRollback(selectedSeq)}>{busy === "rollback" ? "回退中…" : "回退到此序号"}</button>
              <span className="te-hint">回退 = 追加 system 逆操作；不删除历史事件与回合。</span>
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
  return bs.map(b => b.kind === "dialogue" ? (names.get(b.characterId) || b.characterId) + "：" + b.text : b.kind === "narration" ? "（旁白）" + b.text : "（" + b.text + "）").join("\n");
}

/** M2-2 回合编辑：手动改舞台块（不自动改状态）；生成 / 采用 swipe 备选；最新回合可独立重算状态（仅最新 + 本场未结束）。 */
export function TurnEditModal({ scriptId, turn, isLatest, sceneDone, characters, onClose, onReload, showToast }: {
  scriptId: string; turn: TurnSnapshot; isLatest: boolean; sceneDone: boolean;
  characters: { id: string; name: string }[];
  onClose: () => void; onReload: () => Promise<void> | void; showToast: (m: string) => void;
}) {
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
        try { setBusy("recompute"); const r = await api.recomputeTurn(scriptId, turn.id); await onReload(); showToast("已保存正文并重算状态 · 状态变化 " + (r.diff?.length || 0) + " 项"); }
        catch (er) { await onReload(); setError("正文已保存，但状态重算失败：" + (er as Error).message); showToast("正文已保存，状态重算失败"); }
      } else { await onReload(); showToast("正文已保存（未重算状态）"); }
    } catch (e) { setError("保存失败：" + (e as Error).message); } finally { setBusy(""); }
  }
  async function doRecompute() {
    setError(""); setBusy("recompute");
    try { const r = await api.recomputeTurn(scriptId, turn.id); await onReload(); showToast("已重算本回合状态 · 状态变化 " + (r.diff?.length || 0) + " 项"); }
    catch (e) { setError("重算状态失败：" + (e as Error).message); } finally { setBusy(""); }
  }
  async function genSwipe() {
    setError(""); setBusy("swipe");
    try { const r = await api.swipeTurn(scriptId, turn.id); setSwipes((r.turn.swipes || []).map((s: StageBlock[]) => s.map(b => ({ ...b })))); await onReload(); showToast("已生成备选（swipe）"); }
    catch (e) { setError("生成备选失败：" + (e as Error).message); } finally { setBusy(""); }
  }
  async function applySwipe(i: number) {
    setError(""); setBusy("apply" + i);
    try { const r = await api.applyTurnSwipe(scriptId, turn.id, i); setDraft(turnDraft(r.turn.blocks || [])); setSwipes((r.turn.swipes || []).map((s: StageBlock[]) => s.map(b => ({ ...b })))); await onReload(); showToast("已采用备选为正文（未重算状态）"); }
    catch (e) { setError("采用备选失败：" + (e as Error).message); } finally { setBusy(""); }
  }
  return (
    <Dlg wide title={"编辑回合 · Turn " + String(turn.index + 1).padStart(2, "0")} sub="手动编辑舞台块并保存（不改状态）；生成 / 采用 swipe 备选；最新回合可独立重算状态（重跑场记 → 校验 → 追加新事件；历史只增不删）。" onClose={onClose} footer={<button className="btn ghost" type="button" onClick={onClose}>关闭</button>}>
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      <div className="te-list">
        {draft.map((b, i) => (
          <div className="te-block" key={i} data-block={i}>
            <div className="te-row">
              <select aria-label={"第 " + (i + 1) + " 块类型"} value={b.kind} onChange={(e) => setKind(i, e.target.value)}><option value="narration">旁白</option><option value="dialogue">对白</option><option value="action">舞台说明</option></select>
              {b.kind === "dialogue" ? <select aria-label={"第 " + (i + 1) + " 块角色"} value={b.characterId || ""} onChange={(e) => updateBlock(i, { characterId: e.target.value })}>{characters.map(c => <option key={c.id} value={c.id}>{c.name}（{c.id}）</option>)}</select> : <span className="te-hint">{b.kind === "narration" ? "旁白（无角色）" : "舞台说明（无角色）"}</span>}
              <span className="spacer"></span>
              <button className="btn sm ghost" type="button" disabled={i === 0} onClick={() => move(i, -1)} title="上移">↑</button>
              <button className="btn sm ghost" type="button" disabled={i === draft.length - 1} onClick={() => move(i, 1)} title="下移">↓</button>
              <button className="btn sm danger" type="button" onClick={() => setDraft(prev => prev.filter((_, j) => j !== i))}>删除</button>
            </div>
            <textarea aria-label={"第 " + (i + 1) + " 块正文"} value={b.text} onChange={(e) => updateBlock(i, { text: e.target.value })} rows={2}></textarea>
          </div>
        ))}
      </div>
      <div className="manage-actions"><button className="btn sm ghost" type="button" onClick={() => setDraft(prev => [...prev, { kind: "narration", text: "" }])}>＋ 添加舞台块</button></div>
      <div className="te-actions">
        <button className="btn sm primary" type="button" disabled={busy !== ""} onClick={() => void doSave(false)}>{busy === "save" ? "保存中…" : "保存正文"}</button>
        <button className="btn sm" type="button" disabled={busy !== "" || !canRecompute} title={canRecompute ? "" : (sceneDone ? "本场已结束，不能重算状态" : "只有最新回合支持重算状态")} onClick={() => void doSave(true)}>{busy === "recompute" ? "重算中…" : "保存并重算状态"}</button>
        <button className="btn sm ghost" type="button" disabled={busy !== "" || !canRecompute} title={canRecompute ? "" : (sceneDone ? "本场已结束，不能重算状态" : "只有最新回合支持重算状态")} onClick={() => void doRecompute()}>单独重算状态</button>
        <span className="te-hint">{canRecompute ? "「保存正文」只改文字，不改状态；「重算状态」重跑场记并追加新事件（旧事件保留在历史里）。" : (sceneDone ? "本场已结束：只能编辑正文 / 备选，不能重算状态。" : "只有最新回合支持重算状态；其它回合可编辑正文与备选。")}</span>
      </div>
      <div className="te-swipe">
        <div className="rail-label"><span>swipe 备选</span><span>{swipes.length}</span></div>
        <div className="manage-actions"><button className="btn sm" type="button" disabled={busy !== ""} onClick={() => void genSwipe()}>{busy === "swipe" ? "生成备选中…" : "生成备选（LLM）"}</button><span className="te-hint">swipe 只生成另一种舞台演出备选，不改状态；采用后如需要请再重算状态。</span></div>
        {swipes.length ? swipes.map((s, i) => (
          <div className="te-swipe-item" key={i}><pre>{blocksText(s, nameMap)}</pre><button className="btn sm" type="button" disabled={busy !== ""} onClick={() => void applySwipe(i)}>{busy === "apply" + i ? "采用中…" : "采用为正文"}</button></div>
        )) : <div className="rail-empty">暂无备选。</div>}
      </div>
    </Dlg>
  );
}
export function ScriptsModal({ scripts, currentId, onSelect, onCreated, onClose, showToast }: { scripts: ScriptListItem[]; currentId: string; onSelect: (id: string) => void; onCreated: (id: string) => Promise<void> | void; onClose: () => void; showToast: (m: string) => void }) {
  const [title, setTitle] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function create(template: "blank" | "demo") {
    setBusy(true); setError("");
    try { const r = await api.createScript(title.trim() || (template === "blank" ? "未命名剧本" : "演示剧本"), template); await onCreated(r.scriptId); showToast(template === "blank" ? "已新建空白剧本" : "已新建演示剧本"); onClose(); }
    catch (e) { setError("新建失败：" + (e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Dlg title="剧本库" sub="每一本剧本包含自己的章、场、人物表、地点、设定、线索、事实、回合与事件" onClose={onClose} footer={<button className="btn ghost" type="button" onClick={onClose}>关闭</button>}>
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      {scripts.map(s => (
        <div className="script-item" key={s.id}>
          <div style={{ minWidth: 0, flex: 1 }}><div className="si-title">{s.title}</div><div className="si-sub">{s.chapterCount} 章 · {s.sceneCount} 场 · {s.premise || "（未写简介）"}</div></div>
          <button className="btn sm" type="button" disabled={s.id === currentId} onClick={() => { onSelect(s.id); onClose(); }}>{s.id === currentId ? "当前" : "打开"}</button>
        </div>
      ))}
      <div className="manage-add" style={{ marginTop: "14px" }}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="新剧本标题（可留空）" aria-label="新剧本标题" />
        <button className="btn sm primary" type="button" disabled={busy} onClick={() => void create("blank")}>新建空白剧本</button>
        <button className="btn sm" type="button" disabled={busy} onClick={() => void create("demo")}>再建演示剧本</button>
      </div>
    </Dlg>
  );
}

function coverBytes(dataUrl: string): number { const i = dataUrl.indexOf(","); return i < 0 ? 0 : Math.floor((dataUrl.length - i - 1) * 3 / 4); }

/** 本机图片 → 封面 data URL：最长边压到 1600px，铺深色底转 JPEG（默认 0.85，超大时逐档降质）。 */
async function fileToCover(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("只支持 PNG / JPEG / WebP / GIF 图片");
  if (file.size > 20 * 1024 * 1024) throw new Error("图片过大（超过 20MB）");
  const dataUrl = await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(new Error("读取图片失败")); fr.readAsDataURL(file); });
  const img = await new Promise<HTMLImageElement>((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("图片无法解码")); im.src = dataUrl; });
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
  const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("浏览器不支持图片处理");
  ctx.fillStyle = "#14121f"; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
  let out = canvas.toDataURL("image/jpeg", 0.85);
  for (const q of [0.72, 0.6, 0.5, 0.4]) { if (coverBytes(out) <= 1.9 * 1024 * 1024) break; out = canvas.toDataURL("image/jpeg", q); }
  if (coverBytes(out) > 2 * 1024 * 1024) throw new Error("图片压缩后仍超过 2MB，请换一张更小的图片");
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ""; const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...Array.from(bytes.subarray(i, i + chunk)));
  return btoa(bin);
}
/** 从私有剧本包（.lspkg = ZIP）里读取封面 assets/cover.* 并转成 data URL。 */
async function coverFromPackageFile(file: File): Promise<string> {
  if (file.size > 32 * 1024 * 1024) throw new Error("文件过大（超过 32MB）");
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(new Uint8Array(await file.arrayBuffer())); } catch { throw new Error("不是合法的 .lspkg 剧本包（ZIP 读取失败）"); }
  let rel = "";
  const mf = files["manifest.json"];
  if (mf) { try { const man = JSON.parse(strFromU8(mf)) as { cover?: string }; if (typeof man.cover === "string") rel = man.cover; } catch { /* 损坏的 manifest 回退查找 assets/cover */ } }
  if (!/^assets\/cover\.(png|jpg|jpeg|webp|gif)$/i.test(rel)) rel = Object.keys(files).find(n => /^assets\/cover\.(png|jpg|jpeg|webp|gif)$/i.test(n)) || "";
  if (!rel) throw new Error("剧本包里没有封面图片（assets/cover）");
  const bytes = files[rel]; if (!bytes) throw new Error("剧本包里缺少封面资产：" + rel);
  const ext = rel.split(".").pop()!.toLowerCase(); const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "image/" + ext;
  const raw = "data:" + mime + ";base64," + bytesToBase64(bytes);
  if (coverBytes(raw) > 2 * 1024 * 1024) throw new Error("剧本包里的封面超过 2MB 上限");
  return raw;
}
function rv(row: HTMLElement | null, name: string): string {
  if (!row) return ""; const el = row.querySelector("[name=" + name + "]") as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
  return el ? String(el.value) : "";
}
function rc(row: HTMLElement | null, name: string): boolean {
  const el = row ? row.querySelector("[name=" + name + "]") as HTMLInputElement | null : null; return !!el && el.checked;
}
function clearRow(row: HTMLElement | null) { row?.querySelectorAll("input, textarea").forEach(el => { (el as HTMLInputElement | HTMLTextAreaElement).value = ""; }); }

export function PersonaModal({ onClose, showToast }: { onClose: () => void; showToast: (m: string) => void }) {
  const [loaded, setLoaded] = useState(false); const [saving, setSaving] = useState(false); const [error, setError] = useState("");
  const [p, setP] = useState<UserPersona>({}); const [carry, setCarry] = useState(false);
  useEffect(() => {
    api.getPersona().then((r) => { setP(r || {}); try { setCarry(localStorage.getItem("lsp-package-persona") === "on"); } catch { /* ignore */ } setLoaded(true); })
      .catch((e: Error) => { setError("读取用户档案失败：" + e.message); setLoaded(true); });
  }, []);
  const set = (k: keyof UserPersona, v: string) => setP(prev => ({ ...prev, [k]: v }));
  async function save() {
    setSaving(true); setError("");
    try {
      await api.savePersona(p);
      try { localStorage.setItem("lsp-package-persona", carry ? "on" : "off"); } catch { /* ignore */ }
      showToast(carry ? "用户档案已保存（跨剧本共用；导出剧本包会携带）" : "用户档案已保存（跨剧本共用；导出剧本包默认不携带）");
      onClose();
    } catch (e) { setError("保存失败：" + (e as Error).message); } finally { setSaving(false); }
  }
  return (
    <Dlg wide title="用户档案（persona）" sub="跨剧本共用的「你」：称呼、名字、代词、口头禅、雷点与扮演偏好，独立于剧本里的「我的角色」；不设置时不影响游玩。" onClose={onClose}
      footer={<><button className="btn ghost" type="button" onClick={onClose}>取消</button><button className="btn primary" type="button" disabled={saving || !loaded} onClick={() => void save()}>保存用户档案</button></>}>
      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      {!loaded ? <div className="rail-empty"><span className="spinner" aria-hidden="true"></span> 读取用户档案…</div> : (
        <div className="manage-fields">
          <label>称呼（NPC 怎么称呼你）<input value={p.address || ""} onChange={e => set("address", e.target.value)} placeholder="如：阿岚 / 小岚" aria-label="称呼" /></label>
          <label>名字<input value={p.name || ""} onChange={e => set("name", e.target.value)} placeholder="你的名字（可选）" aria-label="名字" /></label>
          <label>代词<input value={p.pronouns || ""} onChange={e => set("pronouns", e.target.value)} placeholder="如：他 / 她 / ta" aria-label="代词" /></label>
          <label>口头禅 / 说话习惯<input value={p.catchphrase || ""} onChange={e => set("catchphrase", e.target.value)} placeholder="可选" aria-label="口头禅" /></label>
          <label className="mf-full">雷点（请避免的称呼 / 桥段 / 内容）<textarea value={p.petPeeves || ""} onChange={e => set("petPeeves", e.target.value)} placeholder="可选" aria-label="雷点" /></label>
          <label className="mf-full">扮演偏好（希望的氛围 / 互动方式）<textarea value={p.playPreferences || ""} onChange={e => set("playPreferences", e.target.value)} placeholder="可选" aria-label="扮演偏好" /></label>
          <div className="mf-full" style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "11px", color: "var(--text-2)" }}>
            <input type="checkbox" aria-label="导出剧本包时携带用户档案" checked={carry} onChange={e => setCarry(e.target.checked)} />导出剧本包时携带用户档案（默认不携带；导入带档案的包会写入本机用户档案）
          </div>
          <div className="mf-full" style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: 1.6 }}>用户档案只存本机、跨剧本共用；以【用户档案】在规则预算内注入上下文（不设置时不注入）。导出剧本包默认不携带；勾选后包内会包含 persona.json。</div>
        </div>
      )}
    </Dlg>
  );
}
export function ScriptEditorModal({ scriptId, snap, onClose, onReload, showToast }: { scriptId: string; snap: ScriptSnapshot; onClose: () => void; onReload: () => Promise<void> | void; showToast: (m: string) => void }) {
  const [tab, setTab] = useState<"script" | "chapters" | "scenes" | "director" | "characters" | "locations" | "lore" | "threads" | "facts">("script");
  const [cover, setCover] = useState(snap.script.cover || "");
  const [cardFormats, setCardFormats] = useState<Record<string, string>>({});
  const chapters = snap.chapters; const scenes = snap.scenes; const characters = snap.characters; const locations = snap.locations;
  const recapPlayerReady = !!snap.script.playerCharacterId && characters.some(c => c.id === snap.script.playerCharacterId);
  async function act(fn: () => Promise<unknown>, okMsg: string) {
    try { await fn(); await onReload(); showToast(okMsg); } catch (e) { showToast("操作失败：" + (e as Error).message); }
  }
  async function uploadAtmo(kind: "chapter" | "scene" | "character", id: string, file: File, input?: HTMLInputElement) {
    try {
      const dataUrl = await fileToCover(file);
      if (kind === "chapter") await api.updateChapter(scriptId, id, { background: dataUrl });
      else if (kind === "scene") await api.updateScene(scriptId, id, { background: dataUrl });
      else await api.updateCharacter(scriptId, id, { avatar: dataUrl });
      await onReload(); showToast(kind === "character" ? "头像已更新" : "背景已更新");
    } catch (e) { showToast("上传失败：" + (e as Error).message); }
    finally { if (input) input.value = ""; }
  }
  function saveScript(row: HTMLElement | null) {
    const rules = rv(row, "rules").split("\n").map(s => s.trim()).filter(Boolean);
    void act(() => api.updateScript(scriptId, { title: rv(row, "title"), premise: rv(row, "premise"), intro: rv(row, "intro"), mode: rv(row, "mode"), style: rv(row, "style"), narratorTone: rv(row, "narratorTone"), rules, cover, playerCharacterId: rv(row, "playerCharacterId") }), "剧本信息已保存");
  }
  function sceneCastFromRow(row: HTMLElement | null): string[] {
    const out: string[] = []; row?.querySelectorAll("input[data-cast]").forEach(el => { if ((el as HTMLInputElement).checked) out.push((el as HTMLInputElement).getAttribute("data-cast") || ""); });
    return out.filter(Boolean);
  }
  function saveScene(id: string, row: HTMLElement | null) {
    void act(() => api.updateScene(scriptId, id, { title: rv(row, "title"), chapterId: rv(row, "chapterId"), locationId: rv(row, "locationId"), time: rv(row, "time"), mood: rv(row, "mood"), goal: rv(row, "goal"), cast: sceneCastFromRow(row), ensemble: rv(row, "ensemble").split("\n").map(s => s.trim()).filter(Boolean) }), "场次已保存");
  }
  function addScene(row: HTMLElement | null) {
    const title = (row ? row.querySelector("[name=newTitle]") as HTMLInputElement | null : null)?.value.trim() || "";
    const chapterId = (row ? row.querySelector("[name=newChapterId]") as HTMLSelectElement | null : null)?.value || (chapters[0]?.id || "");
    if (!title) { showToast("需要新场次标题"); return; }
    if (!chapterId) { showToast("请先创建一个章"); return; }
    void (async () => { try { await api.addScene(scriptId, { chapterId, title, locationId: locations[0]?.id || "" }); await onReload(); showToast("已新增场次"); clearRow(row); } catch (e) { showToast("新增失败：" + (e as Error).message); } })();
  }
  const tabBtn = (id: typeof tab, label: string) => <button key={id} className="rail-tab" type="button" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>;
  return (
    <Dlg wide title="剧本资料" sub="增删改章、场、地点、设定、线索、事实与剧本信息；所有修改即时落本机 SQLite。" onClose={onClose} footer={<button className="btn ghost" type="button" onClick={onClose}>关闭</button>}>
      <div className="manage-tabs" role="tablist" aria-label="剧本资料分区">{tabBtn("script", "剧本信息")}{tabBtn("chapters", "章")}{tabBtn("scenes", "场")}{tabBtn("director", "动态导演")}{tabBtn("characters", "人物")}{tabBtn("locations", "地点")}{tabBtn("lore", "设定")}{tabBtn("threads", "线索")}{tabBtn("facts", "事实")}</div>

      {tab === "script" ? (
        <div className="manage-row" data-row><div className="manage-fields">
          <label className="mf-full">标题<input name="title" defaultValue={snap.script.title} /></label>
          <label className="mf-full">简介（卡片预览一句话）<input name="premise" defaultValue={snap.script.premise} /></label>
          <div className="mf-full" style={{ display: "flex", flexDirection: "column", gap: "4px" }}><span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>剧本介绍（Markdown）</span><textarea name="intro" defaultValue={snap.script.intro || ""} style={{ minHeight: "160px" }}></textarea><div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}><label className="btn sm" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center" }}><input type="file" accept=".md,.markdown,text/markdown,text/plain" style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e: ChangeEvent<HTMLInputElement>) => { const inputEl = e.currentTarget; const f = inputEl.files && inputEl.files[0]; if (!f) return; void (async () => { const text = await f.text(); const row = inputEl.closest(".manage-row") as HTMLElement | null; const ta = row ? row.querySelector("textarea[name=intro]") as HTMLTextAreaElement | null : null; if (ta) ta.value = text; showToast("已载入 " + f.name + "，点「保存剧本信息」生效"); })(); }} />载入 Markdown 文件…</label><span style={{ fontSize: "10px", color: "var(--text-muted)" }}>载入后显示在剧本首页介绍页；也支持直接粘贴/编辑</span></div></div>
          <div className="mf-full" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>首页封面图片（优先用图片，未设置则用渐变色块）</span>
            <div className={"cover-set-preview" + (cover ? " has-image" : "")}>{cover ? <img src={cover} alt="首页封面预览" /> : <span>渐变色块（默认）</span>}</div>
            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <label className="btn sm" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center" }}><input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-cover-file style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e: ChangeEvent<HTMLInputElement>) => { const inputEl = e.currentTarget; const f = inputEl.files && inputEl.files[0]; if (!f) return; void (async () => { try { const d = await fileToCover(f); setCover(d); showToast("已选封面，点「保存剧本信息」生效"); } catch (er) { showToast("封面加载失败：" + (er as Error).message); } inputEl.value = ""; })(); }} />选择本机图片…</label>
              <label className="btn sm" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center" }}><input type="file" accept=".lspkg,application/zip" data-cover-package style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e: ChangeEvent<HTMLInputElement>) => { const inputEl = e.currentTarget; const f = inputEl.files && inputEl.files[0]; if (!f) return; void (async () => { try { const d = await coverFromPackageFile(f); setCover(d); showToast("已从剧本包读取封面，点「保存剧本信息」生效"); } catch (er) { showToast("读取封面失败：" + (er as Error).message); } inputEl.value = ""; })(); }} />从剧本包读取封面…</label>
              {cover ? <button className="btn sm ghost" type="button" onClick={() => { setCover(""); showToast("已移除封面，点「保存剧本信息」生效"); }}>移除封面</button> : null}
              <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>本机图片会压缩为 JPEG（≤2MB）；也可从 .lspkg 剧本包读取 assets/cover 作为封面</span>
            </div>
          </div>
          <label>文风<input name="style" defaultValue={snap.script.style} /></label>
          <label>旁白口吻<input name="narratorTone" defaultValue={snap.script.narratorTone} /></label>
          <div className="mf-full perf-templates" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>演出配置模板（一键套用文风与旁白口吻，再点「保存剧本信息」生效）</span>
            <div className="perf-template-row" style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {PERFORMANCE_TEMPLATES.map(t => <button key={t.id} className="btn sm ghost perf-template" type="button" title={t.hint + "｜文风：" + t.style + "｜旁白：" + t.narratorTone} aria-label={"套用演出模板：" + t.label} onClick={(e) => { const row = e.currentTarget.closest("[data-row]") as HTMLElement | null; if (!row) return; const inputs = Array.from(row.querySelectorAll("input")); const styleEl = inputs.find(x => x.getAttribute("name") === "style") as HTMLInputElement | undefined; const toneEl = inputs.find(x => x.getAttribute("name") === "narratorTone") as HTMLInputElement | undefined; if (styleEl) styleEl.value = t.style; if (toneEl) toneEl.value = t.narratorTone; showToast("已套用演出模板：" + t.label + "（点「保存剧本信息」生效）"); }}>{t.label}</button>)}
            </div>
            <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>模板只填充「文风」与「旁白口吻」两个字段，不修改规则、人物或已有事件；保存后主演出提示词与后续回合采用新的演出口径。</span>
          </div>
          <label className="mf-full">剧本类型<select name="mode" defaultValue={snap.script.mode === "immersive" ? "immersive" : "director"}><option value="director">导演剧本（全知视角）</option><option value="immersive">沉浸剧本（以我的角色为中心）</option></select></label>
          <div className="mf-full" style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: 1.6 }}>剧本类型用于剧本库标记与筛选（导演 / 沉浸）。沉浸剧本建议同时设置「我的角色」；动态章节导演草案在「动态导演」分区生成、编辑，确认后才落库。</div>
          <label className="mf-full">我的角色（只有你能扮演；AI 不会替 ta 说话或做决定）<select name="playerCharacterId" defaultValue={snap.script.playerCharacterId || ""}><option value="">不设置（只当导演或旁观）</option>{snap.characters.map(c => <option key={c.id} value={c.id}>{c.name}{c.tier === "bit" ? "（场次人物）" : ""}</option>)}</select></label>
          <div className="mf-full" style={{ fontSize: "10px", color: "var(--text-muted)", lineHeight: 1.6 }}>选中后，说者行会显示「我 · 角色名」；该人物需在当前场出场才能发言（可在右栏人物表召回或加入本场）。主演出与场记不会替 ta 发言或决定 ta 的行动；历史回合不受影响。</div>
          <label className="mf-full">硬规则（每行一条）<textarea name="rules" defaultValue={snap.script.rules.join("\n")}></textarea></label>
          <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => saveScript(e.currentTarget.closest("[data-row]") as HTMLElement)}>保存剧本信息</button></div>
        </div></div>
      ) : null}

      {tab === "director" ? <DirectorPanel scriptId={scriptId} snap={snap} onReload={onReload} showToast={showToast} /> : null}

      {tab === "characters" ? (<div>
        {characters.map(c => (
          <div className="manage-row" key={c.id}><div className="manage-fields">
            <div className="mf-full" style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              <span className="char-avatar" aria-hidden="true">{c.avatar ? <img src={c.avatar} alt="" /> : c.name.slice(0, 1)}</span>
              <strong style={{ color: "var(--text)" }}>{c.name}</strong>
              <span className="lore-meta">{c.tier}</span>
              <label className="btn sm" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center", position: "relative", flexDirection: "row" }}>上传头像 / 立绘
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label={"上传头像：" + c.name} style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e) => { const f = e.target.files && e.target.files[0]; const inp = e.currentTarget; if (f) void uploadAtmo("character", c.id, f, inp); }} />
              </label>
              {c.avatar ? <button className="btn sm ghost" type="button" onClick={() => void act(() => api.updateCharacter(scriptId, c.id, { avatar: "" }), "头像已移除")}>移除头像</button> : null}
              <span style={{ fontSize: "10px", color: "var(--text-muted)" }}>png/jpeg/webp/gif，本机压缩为 JPEG（≤2MB）；显示在角色卡、对白头像与在场角色处。</span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                <select aria-label={"角色卡导出格式：" + c.name} value={cardFormats[c.id] || "png"} onChange={(e) => setCardFormats(prev => ({ ...prev, [c.id]: e.target.value }))} style={{ width: "auto", height: "28px" }}>
                  <option value="png">PNG 角色卡</option><option value="charx">CHARX 角色卡</option><option value="json">CCv3 JSON</option>
                </select>
                <a className="btn sm" href={"/api/scripts/" + encodeURIComponent(scriptId) + "/characters/" + encodeURIComponent(c.id) + "/card?format=" + (cardFormats[c.id] || "png")} download aria-label={"导出角色卡：" + c.name}>导出角色卡</a>
              </span>
            </div>
          </div></div>
        ))}
      </div>) : null}
      {tab === "chapters" ? (<div>
        {chapters.map(ch => {
          const chapterScenes = scenes.filter(s => s.chapterId === ch.id);
          const chapterEnded = ch.state === "done" || (chapterScenes.length > 0 && chapterScenes.every(s => s.state === "done"));
          return (
          <div className="manage-row" data-row key={ch.id}><div className="manage-fields">
            <div className="mf-full director-origin">来源：{ch.origin === "generated" ? "草案生成（generated）" : "手动创建（manual）"}</div>
            <label>章标题<input name="title" defaultValue={ch.title} /></label>
            <label>目标<input name="goal" defaultValue={ch.goal} /></label>
            <label className="mf-full">梗概<textarea name="synopsis" defaultValue={ch.synopsis}></textarea></label>
            <div className="mf-full atmo-field" data-atmo="chapter" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span>章幕背景（可选：内置素材或本机图片，≤2MB；无素材时保持现样式）</span>
              <div className="atmo-row">
                <div className={"atmo-preview" + (backgroundImageFor(ch.background) ? " has-image" : "")} style={backgroundImageFor(ch.background) ? { backgroundImage: backgroundImageFor(ch.background) } : undefined}>{!backgroundImageFor(ch.background) ? <span>默认</span> : null}</div>
                <select aria-label="章幕背景预设" value={ch.background && ch.background.startsWith("preset:") ? ch.background : ""} onChange={(e) => { const v = e.target.value; void act(() => api.updateChapter(scriptId, ch.id, { background: v }), v ? "章幕背景已设置" : "章幕背景已移除"); }}>
                  <option value="">无背景 / 默认样式</option>
                  {BACKGROUND_PRESETS.map(p => <option key={p.id} value={p.value}>{p.label}</option>)}
                </select>
                <label className="btn sm" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center", position: "relative", flexDirection: "row" }}>上传图片
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="上传章幕背景图片" style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e) => { const f = e.target.files && e.target.files[0]; const inp = e.currentTarget; if (f) void uploadAtmo("chapter", ch.id, f, inp); }} />
                </label>
                {ch.background ? <button className="btn sm ghost" type="button" onClick={() => void act(() => api.updateChapter(scriptId, ch.id, { background: "" }), "章幕背景已移除")}>移除背景</button> : null}
              </div>
            </div>
            <div className="mf-full recap-block" data-recap="chapter" style={{ fontSize: "11px", color: "var(--text-muted)", lineHeight: 1.6, display: "flex", flexDirection: "column", gap: "6px" }}>
              <span>第一人称回顾（你的角色视角，仅我的视角可见）{ch.recapMeta ? " · 来源事件 #" + (ch.recapMeta.fromSeq ?? "?") + "–#" + (ch.recapMeta.toSeq ?? "?") : ""}</span>
              {ch.recap ? <textarea key={"recap-" + ch.recap} name="recap" defaultValue={ch.recap} aria-label="章末第一人称回顾内容"></textarea> : <span style={{ color: "var(--text-muted)" }}>{!recapPlayerReady ? "（先在「剧本信息」设置「我的角色」）" : chapterEnded ? "（尚未生成；点「生成章末回顾」）" : "（章结束后可生成）"}</span>}
              <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                <button className="btn sm" type="button" disabled={!recapPlayerReady || !chapterEnded} title={!recapPlayerReady ? "需要先在「剧本信息」设置「我的角色」" : !chapterEnded ? "本章尚未结束" : ""} onClick={(e) => { const btn = e.currentTarget; btn.disabled = true; void (async () => { try { await api.generateChapterRecap(scriptId, ch.id); await onReload(); showToast(ch.recap ? "章末回顾已重新生成" : "章末回顾已生成"); } catch (er) { showToast("生成章末回顾失败：" + (er as Error).message); } finally { btn.disabled = false; } })(); }}>{ch.recap ? "重生成章末回顾" : "生成章末回顾"}</button>
                {ch.recap ? <button className="btn sm primary" type="button" onClick={(e) => { const row = e.currentTarget.closest("[data-row]") as HTMLElement; const text = rv(row, "recap").trim(); if (!text) { showToast("回顾内容不能为空"); return; } void (async () => { try { await api.updateChapterRecap(scriptId, ch.id, text); await onReload(); showToast("章末回顾已保存"); } catch (er) { showToast("保存章末回顾失败：" + (er as Error).message); } })(); }}>保存回顾</button> : null}
              </div>
            </div>
            <div className="mf-full" style={{ fontSize: "11px", color: "var(--text-muted)", lineHeight: 1.6, display: "flex", flexDirection: "column", gap: "6px" }}>
              <span>摘要：{ch.summary ? ch.summary : "（尚未生成）"}{ch.summaryMeta ? " · 来源事件 #" + (ch.summaryMeta.fromSeq ?? "?") + "–#" + (ch.summaryMeta.toSeq ?? "?") : ""}</span>
              <div><button className="btn sm" type="button" onClick={(e) => { const btn = e.currentTarget; btn.disabled = true; void (async () => { try { await api.summarizeChapter(scriptId, ch.id); await onReload(); showToast("章摘要已生成"); } catch (er) { showToast("生成章摘要失败：" + (er as Error).message); } finally { btn.disabled = false; } })(); }}>{ch.summary ? "重生成章摘要" : "生成章摘要"}</button></div>
            </div>
            <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => void act(() => api.updateChapter(scriptId, ch.id, { title: rv(e.currentTarget.closest("[data-row]") as HTMLElement, "title"), goal: rv(e.currentTarget.closest("[data-row]") as HTMLElement, "goal"), synopsis: rv(e.currentTarget.closest("[data-row]") as HTMLElement, "synopsis") }), "章已保存")}>保存</button><button className="btn sm danger" type="button" onClick={(e) => { if (window.confirm("删除章「" + ch.title + "」？（其下不能有场次）")) void act(() => api.deleteChapter(scriptId, ch.id), "章已删除"); }}>删除</button></div>
          </div></div>
          ); })}
        <div className="manage-add"><input name="title" placeholder="新章标题" /><input name="goal" placeholder="目标（可选）" /><button className="btn sm" type="button" onClick={(e) => { const row = e.currentTarget.closest(".manage-add") as HTMLElement; const title = rv(row, "title").trim(); if (!title) { showToast("需要章标题"); return; } void (async () => { try { await api.addChapter(scriptId, { title, goal: rv(row, "goal") }); await onReload(); showToast("已新增章"); clearRow(row); } catch (er) { showToast("新增失败：" + (er as Error).message); } })(); }}>新增章</button></div>
      </div>) : null}

      {tab === "scenes" ? (<div>
        {scenes.map(sc => {
          const sceneEnded = sc.state === "done";
          return (
          <div className="manage-row" data-row key={sc.id}><div className="manage-fields">
            <div className="mf-full director-origin">来源：{sc.origin === "generated" ? "草案生成（generated）" : "手动创建（manual）"}</div>
            <label>场次标题<input name="title" defaultValue={sc.title} /></label>
            <label>所属章<select name="chapterId" defaultValue={sc.chapterId}>{chapters.map(ch => <option key={ch.id} value={ch.id}>{ch.title}</option>)}</select></label>
            <label>地点<select name="locationId" defaultValue={sc.locationId}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
            <label>时间<input name="time" defaultValue={sc.time} /></label>
            <label>氛围<input name="mood" defaultValue={sc.mood} /></label>
            <label className="mf-full">目的<input name="goal" defaultValue={sc.goal} /></label>
            <div className="mf-full"><span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>初始在场角色</span><div className="cast-checks">{characters.map(c => <label key={c.id}><input type="checkbox" data-cast={c.id} defaultChecked={sc.cast.includes(c.id)} />{c.name}</label>)}</div></div>
            <label className="mf-full">群像（非角色，每行一条）<textarea name="ensemble" defaultValue={(sc.ensemble || []).join("\n")}></textarea></label>
            <div className="mf-full atmo-field" data-atmo="scene" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span>场头背景（可选：内置素材或本机图片，≤2MB；无素材时保持现样式）</span>
              <div className="atmo-row">
                <div className={"atmo-preview" + (backgroundImageFor(sc.background) ? " has-image" : "")} style={backgroundImageFor(sc.background) ? { backgroundImage: backgroundImageFor(sc.background) } : undefined}>{!backgroundImageFor(sc.background) ? <span>默认</span> : null}</div>
                <select aria-label="场头背景预设" value={sc.background && sc.background.startsWith("preset:") ? sc.background : ""} onChange={(e) => { const v = e.target.value; void act(() => api.updateScene(scriptId, sc.id, { background: v }), v ? "场头背景已设置" : "场头背景已移除"); }}>
                  <option value="">无背景 / 默认样式</option>
                  {BACKGROUND_PRESETS.map(p => <option key={p.id} value={p.value}>{p.label}</option>)}
                </select>
                <label className="btn sm" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center", position: "relative", flexDirection: "row" }}>上传图片
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="上传场头背景图片" style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e) => { const f = e.target.files && e.target.files[0]; const inp = e.currentTarget; if (f) void uploadAtmo("scene", sc.id, f, inp); }} />
                </label>
                {sc.background ? <button className="btn sm ghost" type="button" onClick={() => void act(() => api.updateScene(scriptId, sc.id, { background: "" }), "场头背景已移除")}>移除背景</button> : null}
              </div>
              <label style={{ margin: 0, flexDirection: "row", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>环境音（内置合成，无外链，默认关，一键静音）
                <select aria-label="场次环境音" value={sc.ambient || ""} onChange={(e) => { const v = e.target.value; void act(() => api.updateScene(scriptId, sc.id, { ambient: v }), v ? "环境音已设置" : "环境音已关闭"); }}>
                  <option value="">无环境音（默认关）</option>
                  {AMBIENT_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
            </div>
            <div className="mf-full recap-block" data-recap="scene" style={{ fontSize: "11px", color: "var(--text-muted)", lineHeight: 1.6, display: "flex", flexDirection: "column", gap: "6px" }}>
              <span>第一人称回顾（你的角色视角，仅我的视角可见）{sc.recapMeta ? " · 来源事件 #" + (sc.recapMeta.fromSeq ?? "?") + "–#" + (sc.recapMeta.toSeq ?? "?") : ""}</span>
              {sc.recap ? <textarea key={"recap-" + sc.recap} name="recap" defaultValue={sc.recap} aria-label="场末第一人称回顾内容"></textarea> : <span style={{ color: "var(--text-muted)" }}>{!recapPlayerReady ? "（先在「剧本信息」设置「我的角色」）" : sceneEnded ? "（尚未生成；点「生成场末回顾」）" : "（本场结束后可生成）"}</span>}
              <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                <button className="btn sm" type="button" disabled={!recapPlayerReady || !sceneEnded} title={!recapPlayerReady ? "需要先在「剧本信息」设置「我的角色」" : !sceneEnded ? "本场尚未结束" : ""} onClick={(e) => { const btn = e.currentTarget; btn.disabled = true; void (async () => { try { await api.generateSceneRecap(scriptId, sc.id); await onReload(); showToast(sc.recap ? "场末回顾已重新生成" : "场末回顾已生成"); } catch (er) { showToast("生成场末回顾失败：" + (er as Error).message); } finally { btn.disabled = false; } })(); }}>{sc.recap ? "重生成场末回顾" : "生成场末回顾"}</button>
                {sc.recap ? <button className="btn sm primary" type="button" onClick={(e) => { const row = e.currentTarget.closest("[data-row]") as HTMLElement; const text = rv(row, "recap").trim(); if (!text) { showToast("回顾内容不能为空"); return; } void (async () => { try { await api.updateSceneRecap(scriptId, sc.id, text); await onReload(); showToast("场末回顾已保存"); } catch (er) { showToast("保存场末回顾失败：" + (er as Error).message); } })(); }}>保存回顾</button> : null}
              </div>
            </div>
            <div className="mf-full" style={{ fontSize: "11px", color: "var(--text-muted)", lineHeight: 1.6, display: "flex", flexDirection: "column", gap: "6px" }}>
              <span>摘要：{sc.summary ? sc.summary : "（尚未生成）"}{sc.summaryMeta ? " · 来源事件 #" + (sc.summaryMeta.fromSeq ?? "?") + "–#" + (sc.summaryMeta.toSeq ?? "?") : ""}</span>
              <div><button className="btn sm" type="button" onClick={(e) => { const btn = e.currentTarget; btn.disabled = true; void (async () => { try { await api.summarizeScene(scriptId, sc.id); await onReload(); showToast("场摘要已生成"); } catch (er) { showToast("生成场摘要失败：" + (er as Error).message); } finally { btn.disabled = false; } })(); }}>{sc.summary ? "重生成场摘要" : "生成场摘要"}</button></div>
            </div>
            <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => saveScene(sc.id, e.currentTarget.closest("[data-row]") as HTMLElement)}>保存</button><button className="btn sm danger" type="button" onClick={() => { if (window.confirm("删除场次「" + sc.title + "」？（已有回合的场次不能删除）")) void act(() => api.deleteScene(scriptId, sc.id), "场次已删除"); }}>删除</button></div>
          </div></div>
          ); })}
        <div className="manage-add"><input name="newTitle" placeholder="新场次标题" /><select name="newChapterId" className="input" style={{ width: "auto", height: "32px" }}>{chapters.map(ch => <option key={ch.id} value={ch.id}>{ch.title}</option>)}</select><button className="btn sm" type="button" onClick={(e) => addScene(e.currentTarget.closest(".manage-add") as HTMLElement)}>新增场次</button></div>
      </div>) : null}

      {tab === "locations" ? (<div>
        {locations.map(l => (
          <div className="manage-row" data-row key={l.id}><div className="manage-fields">
            <label>名称<input name="name" defaultValue={l.name} /></label>
            <label className="mf-full">描述<textarea name="description" defaultValue={l.description}></textarea></label>
            <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => void act(() => api.updateLocation(scriptId, l.id, { name: rv(e.currentTarget.closest("[data-row]") as HTMLElement, "name"), description: rv(e.currentTarget.closest("[data-row]") as HTMLElement, "description") }), "地点已保存")}>保存</button></div>
          </div></div>
        ))}
        <div className="manage-add"><input name="name" placeholder="新地点名称" /><input name="description" placeholder="描述（可选）" /><button className="btn sm" type="button" onClick={(e) => { const row = e.currentTarget.closest(".manage-add") as HTMLElement; const name = rv(row, "name").trim(); if (!name) { showToast("需要地点名称"); return; } void (async () => { try { await api.addLocation(scriptId, { name, description: rv(row, "description") }); await onReload(); showToast("已新增地点"); clearRow(row); } catch (er) { showToast("新增失败：" + (er as Error).message); } })(); }}>新增地点</button></div>
      </div>) : null}

      {tab === "lore" ? (<div>
        {snap.lore.map(l => (
          <div className="manage-row" data-row key={l.id}><div className="manage-fields">
            <label>标题<input name="title" defaultValue={l.title} /></label>
            <label>关键词（逗号分隔）<input name="keys" defaultValue={l.keys.join(", ")} /></label>
            <label className="mf-full">内容<textarea name="content" defaultValue={l.content}></textarea></label>
            <label style={{ flexDirection: "row", alignItems: "center", gap: "6px", gridColumn: "1 / -1" }}><input type="checkbox" name="constant" defaultChecked={l.constant} style={{ width: "auto" }} /><span>常驻（每轮必带）</span></label>
            <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => { const row = e.currentTarget.closest("[data-row]") as HTMLElement; void act(() => api.updateLore(scriptId, l.id, { title: rv(row, "title"), content: rv(row, "content"), keys: rv(row, "keys").split(/[,，]/).map(x => x.trim()).filter(Boolean), constant: rc(row, "constant") }), "设定已保存"); }}>保存</button><button className="btn sm danger" type="button" onClick={() => { if (window.confirm("删除设定「" + l.title + "」？")) void act(() => api.deleteLore(scriptId, l.id), "设定已删除"); }}>删除</button></div>
          </div></div>
        ))}
        <div className="manage-add"><input name="title" placeholder="设定标题" /><input name="keys" placeholder="关键词（逗号分隔）" /><input name="content" placeholder="设定内容" /><button className="btn sm" type="button" onClick={(e) => { const row = e.currentTarget.closest(".manage-add") as HTMLElement; const title = rv(row, "title").trim(); const content = rv(row, "content").trim(); if (!title || !content) { showToast("需要标题与内容"); return; } void (async () => { try { await api.addLore(scriptId, { title, content, keys: rv(row, "keys") }); await onReload(); showToast("已新增设定"); clearRow(row); } catch (er) { showToast("新增失败：" + (er as Error).message); } })(); }}>新增设定</button></div>
      </div>) : null}

      {tab === "threads" ? (<div>
        {snap.threads.map(t => (
          <div className="manage-row" data-row key={t.id}><div className="manage-fields">
            <label>线索标题<input name="title" defaultValue={t.title} /></label>
            <label>状态<select name="status" defaultValue={t.status}><option value="open">open · 进行中</option><option value="advanced">advanced · 已推进</option><option value="resolved">resolved · 已解决</option><option value="abandoned">abandoned · 放弃</option></select></label>
            <label className="mf-full">备注<textarea name="note" defaultValue={t.note}></textarea></label>
            <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => { const row = e.currentTarget.closest("[data-row]") as HTMLElement; void act(() => api.updateThread(scriptId, t.id, { title: rv(row, "title"), status: rv(row, "status"), note: rv(row, "note") }), "线索已保存"); }}>保存</button></div>
          </div></div>
        ))}
        <div className="manage-add"><input name="title" placeholder="新线索标题" /><input name="note" placeholder="备注（可选）" /><button className="btn sm" type="button" onClick={(e) => { const row = e.currentTarget.closest(".manage-add") as HTMLElement; const title = rv(row, "title").trim(); if (!title) { showToast("需要线索标题"); return; } void (async () => { try { await api.addThread(scriptId, { title, note: rv(row, "note") }); await onReload(); showToast("已新增线索"); clearRow(row); } catch (er) { showToast("新增失败：" + (er as Error).message); } })(); }}>新增线索</button></div>
      </div>) : null}

      {tab === "facts" ? (<div>
        {snap.facts.map(f => (
          <div className="manage-row" data-row key={f.id}><div className="manage-fields">
            <label className="mf-full">事实内容<input name="content" defaultValue={f.content} /></label>
            <label>确定性（0..1）<input name="certainty" type="number" step="0.1" min="0" max="1" defaultValue={String(f.certainty)} /></label>
            <div className="manage-actions mf-full"><button className="btn sm primary" type="button" onClick={(e) => { const row = e.currentTarget.closest("[data-row]") as HTMLElement; void act(() => api.updateFact(scriptId, f.id, { content: rv(row, "content"), certainty: Number(rv(row, "certainty")) }), "事实已保存"); }}>保存</button></div>
          </div></div>
        ))}
        <div className="manage-add"><input name="content" placeholder="新事实内容" /><button className="btn sm" type="button" onClick={(e) => { const row = e.currentTarget.closest(".manage-add") as HTMLElement; const content = rv(row, "content").trim(); if (!content) { showToast("需要事实内容"); return; } void (async () => { try { await api.addFact(scriptId, { content }); await onReload(); showToast("已新增事实"); clearRow(row); } catch (er) { showToast("新增失败：" + (er as Error).message); } })(); }}>新增事实</button></div>
      </div>) : null}
    </Dlg>
  );
}

