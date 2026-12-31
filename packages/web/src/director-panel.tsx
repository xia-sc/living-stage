// M3-A 动态章节导演：草案（未确认不入章场 / 回合 / 事件）——生成、重抽、编辑、确认落库、废弃。
import { t as __t } from "./i18n.ts";
import { useEffect, useState } from "react";
import { useApi } from "./api.ts";
import { SelectCombo } from "./select-combo.tsx";
import type { ChapterDraftPayload, ChapterSnapshot, DirectorDraft, SceneDraftPayload, ScriptSnapshot } from "./types.ts";

function draftTitle(d: DirectorDraft): string {
  const p = d.payload as { title?: string };
  return p && typeof p.title === "string" && p.title ? p.title : __t("（无标题）");
}

export function DirectorPanel({ scriptId, snap, onReload, showToast }: { scriptId: string; snap: ScriptSnapshot; onReload: () => Promise<void> | void; showToast: (m: string) => void }) {
  const api = useApi();
  const [drafts, setDrafts] = useState<DirectorDraft[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [busy, setBusy] = useState("");
  const [sceneForm, setSceneForm] = useState<SceneDraftPayload | null>(null);
  const [chapterForm, setChapterForm] = useState<ChapterDraftPayload | null>(null);
  const [ensembleText, setEnsembleText] = useState("");
  const selected = drafts.find(d => d.id === selectedId) || null;

  async function loadDrafts(preferId?: string) {
    try {
      const r = await api.directorDrafts(scriptId);
      const list = r.drafts || [];
      setDrafts(list);
      setSelectedId(prev => (preferId && list.some(d => d.id === preferId)) ? preferId : (prev && list.some(d => d.id === prev) ? prev : (list[0]?.id || "")));
    } catch (e) { showToast(__t("加载草案失败：") + (e as Error).message); }
  }
  useEffect(() => { void loadDrafts(); /* eslint-disable-next-line */ }, [scriptId]);
  useEffect(() => {
    if (!selected) { setSceneForm(null); setChapterForm(null); setEnsembleText(""); return; }
    if (selected.kind === "scene") {
      const p = selected.payload as SceneDraftPayload;
      setSceneForm({ title: p.title || "", chapterId: p.chapterId || "", locationId: p.locationId || "", time: p.time || "", mood: p.mood || "", goal: p.goal || "", entryCondition: p.entryCondition || "", exitCondition: p.exitCondition || "", cast: Array.isArray(p.cast) ? [...p.cast] : [], ensemble: Array.isArray(p.ensemble) ? [...p.ensemble] : [] });
      setEnsembleText((Array.isArray(p.ensemble) ? p.ensemble : []).join("\n"));
      setChapterForm(null);
    } else {
      const p = selected.payload as ChapterDraftPayload;
      setChapterForm({ title: p.title || "", goal: p.goal || "", synopsis: p.synopsis || "" });
      setSceneForm(null); setEnsembleText("");
    }
  }, [selected?.id, selected?.updatedAt]);

  function patchScene(patch: Partial<SceneDraftPayload>) { setSceneForm(f => f ? { ...f, ...patch } : f); }
  function toggleCast(id: string) { setSceneForm(f => { if (!f) return f; const has = f.cast.includes(id); return { ...f, cast: has ? f.cast.filter(x => x !== id) : [...f.cast, id] }; }); }
  async function run(label: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    try { await fn(); } catch (e) { showToast(__t("操作失败：") + (e as Error).message); }
    finally { setBusy(""); }
  }
  async function generateScene() {
    await run("gen-scene", async () => {
      const r = await api.generateSceneDraft(scriptId);
      await loadDrafts(r.draft.id);
      showToast(__t("已生成下一场草案；确认后才创建场次（不污染现有章场 / 事件）"));
    });
  }
  async function generateChapter() {
    await run("gen-chapter", async () => {
      const r = await api.generateChapterDraft(scriptId);
      await loadDrafts(r.draft.id);
      showToast(__t("已生成下一章草案；确认后才创建章节"));
    });
  }
  async function saveSelected() {
    if (!selected) return;
    if (selected.kind === "scene" && sceneForm) {
      const payload: SceneDraftPayload = { ...sceneForm, ensemble: ensembleText.split(/\r?\n/).map(s => s.trim()).filter(Boolean) };
      await run("save", async () => {
        const r = await api.updateDirectorDraft(scriptId, selected.id, payload);
        await loadDrafts(r.draft.id);
        showToast(__t("草案已保存并标记为已编辑；重抽不会覆盖它"));
      });
    } else if (selected.kind === "chapter" && chapterForm) {
      await run("save", async () => {
        const r = await api.updateDirectorDraft(scriptId, selected.id, chapterForm);
        await loadDrafts(r.draft.id);
        showToast(__t("草案已保存并标记为已编辑；重抽不会覆盖它"));
      });
    }
  }
  async function confirmSelected() {
    if (!selected) return;
    await run("confirm", async () => {
      try {
        const r = await api.confirmDirectorDraft(scriptId, selected.id);
        await onReload();
        await loadDrafts();
        showToast(r.scene ? (__t("已确认并创建场次：") + r.scene.title + __t("（来源：草案生成）")) : (__t("已确认并创建章节：") + ((r.chapter as ChapterSnapshot | undefined)?.title || "") + __t("（来源：草案生成）")));
      } catch (e) { showToast(__t("确认失败：") + (e as Error).message); }
    });
  }
  async function discardSelected() {
    if (!selected) return;
    await run("discard", async () => {
      await api.discardDirectorDraft(scriptId, selected.id);
      await loadDrafts();
      showToast(__t("已废弃草案（未创建任何章 / 场）"));
    });
  }

  const sceneCanGenerate = snap.scenes.some(s => s.state === "done");
  const hasSceneDraft = drafts.some(d => d.kind === "scene");
  const hasChapterDraft = drafts.some(d => d.kind === "chapter");
  return (
    <div className="director-panel">
      <div className="director-intro">{__t("动态章节导演：本场收尾建议在舞台场头；这里生成下一场 / 下一章草案。草案只存在")}<code>director_drafts</code> {__t("表，不会写回合 / 事件 / 章场；只有「确认落库」才创建章 / 场并标记来源")}<code>generated</code>{__t("（草案生成）。已编辑的草案在重抽时保留、另存新草案；可废弃或切换后确认旧草案。")}</div>
      <div className="director-actions">
        <button className="btn sm" type="button" disabled={!!busy || !sceneCanGenerate} title={!sceneCanGenerate ? __t("需要先结束至少一场（草案以最近已结束的场次为基准）") : __t("基于最近已结束的场次与摘要 / 事实 / 线索 / 人物状态")} onClick={() => void generateScene()}>{busy === "gen-scene" ? __t("生成中…") : hasSceneDraft ? __t("重抽下一场草案") : __t("生成下一场草案")}</button>
        <button className="btn sm" type="button" disabled={!!busy} title={__t("基于当前进度生成下一章的标题 / 目标 / 梗概")} onClick={() => void generateChapter()}>{busy === "gen-chapter" ? __t("生成中…") : hasChapterDraft ? __t("重抽下一章草案") : __t("生成下一章草案")}</button>
        <span className="director-hint">{sceneCanGenerate ? __t("下一场草案以最近已结束的场次为基准；不会改动现有章场") : __t("先结束一场后，才能生成下一场草案")}</span>
      </div>
      {drafts.length === 0 ? <p className="director-empty">{__t("还没有草案。点上面的按钮生成；草案只有确认后才会落库。")}</p> : (
        <div className="draft-list" role="listbox" aria-label={__t("待确认草案")}>
          {drafts.map(d => (
            <button key={d.id} type="button" role="option" aria-selected={selected?.id === d.id} className={"draft-item" + (selected?.id === d.id ? " active" : "")} onClick={() => setSelectedId(d.id)}>
              <span className="draft-kind">{d.kind === "scene" ? __t("下一场") : __t("下一章")}</span>
              <span className="draft-title">{draftTitle(d)}</span>
              <span className="draft-badge">{d.edited ? __t("已编辑") : __t("AI 草案")}</span>
            </button>
          ))}
        </div>
      )}
      {selected && selected.kind === "scene" && sceneForm ? (
        <div className="manage-row draft-form" data-draft-kind="scene">
          <div className="draft-form-head"><strong>{__t("下一场草案")}</strong><span className="lore-meta">{selected.edited ? __t("已编辑（重抽会另存新草案，不会覆盖）") : __t("AI 草案（未编辑）")}{selected.source && selected.source.baseSceneId ? __t(" · 基准场次：") + String(selected.source.baseSceneId) : ""}</span></div>
          <div className="manage-fields">
            <label>{__t("场次标题")}<input value={sceneForm.title} onChange={e => patchScene({ title: e.target.value })} aria-label={__t("草案场次标题")} /></label>
            <label>{__t("所属章")}<SelectCombo value={sceneForm.chapterId} onChange={v => patchScene({ chapterId: v })} ariaLabel={__t("草案所属章")} options={[
              ...(sceneForm.chapterId && !snap.chapters.some(ch => ch.id === sceneForm.chapterId) ? [{ value: sceneForm.chapterId, label: __t("已失效引用：{0}（请重选）", [sceneForm.chapterId]) }] : []),
              ...snap.chapters.map(ch => ({ value: ch.id, label: ch.title + (ch.origin === "generated" ? __t("（草案生成）") : "") + (ch.state === "done" ? __t("（已结束；确认后重开）") : "") })),
            ]} /></label>
            <label>{__t("地点")}<SelectCombo value={sceneForm.locationId} onChange={v => patchScene({ locationId: v })} ariaLabel={__t("草案地点")} options={[
              { value: "", label: __t("（未指定地点）") },
              ...(sceneForm.locationId && !snap.locations.some(l => l.id === sceneForm.locationId) ? [{ value: sceneForm.locationId, label: __t("已失效引用：{0}（请重选）", [sceneForm.locationId]) }] : []),
              ...snap.locations.map(l => ({ value: l.id, label: l.name })),
            ]} /></label>
            <label>{__t("时间")}<input value={sceneForm.time} onChange={e => patchScene({ time: e.target.value })} aria-label={__t("草案时间")} /></label>
            <label>{__t("氛围")}<input value={sceneForm.mood} onChange={e => patchScene({ mood: e.target.value })} aria-label={__t("草案氛围")} /></label>
            <label>{__t("目的")}<input value={sceneForm.goal} onChange={e => patchScene({ goal: e.target.value })} aria-label={__t("草案目的")} /></label>
            <label>{__t("入场条件")}<input value={sceneForm.entryCondition} onChange={e => patchScene({ entryCondition: e.target.value })} aria-label={__t("草案入场条件")} /></label>
            <label>{__t("出场条件")}<input value={sceneForm.exitCondition} onChange={e => patchScene({ exitCondition: e.target.value })} aria-label={__t("草案出场条件")} /></label>
            <div className="mf-full"><span style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>{__t("初始在场角色（只能引用剧本已有角色）")}</span>
              <div className="cast-checks">{snap.characters.map(c => <label key={c.id}><input type="checkbox" checked={sceneForm.cast.includes(c.id)} onChange={() => toggleCast(c.id)} />{c.name}</label>)}</div>
            </div>
            <label className="mf-full">{__t("群像（非角色，每行一条）")}<textarea value={ensembleText} onChange={e => setEnsembleText(e.target.value)} aria-label={__t("草案群像")}></textarea></label>
          </div>
          <div className="draft-form-actions">
            <button className="btn sm primary" type="button" disabled={!!busy} onClick={() => void saveSelected()}>{busy === "save" ? __t("保存中…") : __t("保存草案修改")}</button>
            <button className="btn sm" type="button" disabled={!!busy} onClick={() => void confirmSelected()}>{busy === "confirm" ? __t("确认中…") : __t("确认落库为下一场")}</button>
            <button className="btn sm danger" type="button" disabled={!!busy} onClick={() => void discardSelected()}>{busy === "discard" ? __t("废弃中…") : __t("废弃草案")}</button>
          </div>
          <p className="director-hint">{__t("确认后会创建新场次（origin = generated）；若所属章已结束会重新打开；现有场次 / 回合 / 事件不会被修改。废弃不会创建任何东西。")}</p>
        </div>
      ) : null}
      {selected && selected.kind === "chapter" && chapterForm ? (
        <div className="manage-row draft-form" data-draft-kind="chapter">
          <div className="draft-form-head"><strong>{__t("下一章草案")}</strong><span className="lore-meta">{selected.edited ? __t("已编辑（重抽会另存新草案，不会覆盖）") : __t("AI 草案（未编辑）")}{selected.source && selected.source.baseChapterId ? __t(" · 基准章：") + String(selected.source.baseChapterId) : ""}</span></div>
          <div className="manage-fields">
            <label className="mf-full">{__t("章标题")}<input value={chapterForm.title} onChange={e => setChapterForm(f => f ? { ...f, title: e.target.value } : f)} aria-label={__t("草案章标题")} /></label>
            <label>{__t("目标")}<input value={chapterForm.goal} onChange={e => setChapterForm(f => f ? { ...f, goal: e.target.value } : f)} aria-label={__t("草案章目标")} /></label>
            <label className="mf-full">{__t("梗概")}<textarea value={chapterForm.synopsis} onChange={e => setChapterForm(f => f ? { ...f, synopsis: e.target.value } : f)} aria-label={__t("草案章梗概")}></textarea></label>
          </div>
          <div className="draft-form-actions">
            <button className="btn sm primary" type="button" disabled={!!busy} onClick={() => void saveSelected()}>{busy === "save" ? __t("保存中…") : __t("保存草案修改")}</button>
            <button className="btn sm" type="button" disabled={!!busy} onClick={() => void confirmSelected()}>{busy === "confirm" ? __t("确认中…") : __t("确认落库为下一章")}</button>
            <button className="btn sm danger" type="button" disabled={!!busy} onClick={() => void discardSelected()}>{busy === "discard" ? __t("废弃中…") : __t("废弃草案")}</button>
          </div>
          <p className="director-hint">{__t("确认后会追加新章（origin = generated）；不会改动现有章 / 场 / 回合 / 事件。废弃不会创建任何东西。")}</p>
        </div>
      ) : null}
    </div>
  );
}
