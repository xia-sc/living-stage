// 前端数据模型（与 server API 对应）。
export type Tier = "lead" | "recurring" | "arc" | "bit";
export type Lifecycle = "planned" | "active" | "archived";
export type AliveStatus = "alive" | "injured" | "unconscious" | "dead" | "missing";
export interface Relationship { target: string; stance: string; trust: number }
export interface CharacterState { id: string; aliveStatus: AliveStatus; locationId: string; mood: string; goals: string[]; conditions: string[]; inventory: string[]; relationships: Relationship[]; knows: string[]; lastChangedSeq: number }
export interface CharacterSnapshot { id: string; scriptId: string; name: string; profile: Record<string, unknown>; tier: Tier; scope: string; scopeRef: string | null; lifecycle: Lifecycle; aliases: string[]; purpose: string; relatedThreads: string[]; firstSeenSeq: number | null; lastSeenSeq: number | null; avatar?: string; state: CharacterState | null }
export interface ChapterSnapshot { id: string; scriptId: string; title: string; goal: string; synopsis: string; state: "open" | "done"; summary: string; summaryMeta?: SummaryMeta | null; recap?: string | null; recapMeta?: SummaryMeta | null; background?: string; origin?: "manual" | "generated" }
export interface SceneSnapshot { id: string; scriptId: string; chapterId: string; title: string; locationId: string; time: string; mood: string; goal: string; entryCondition: string; exitCondition: string; cast: string[]; ensemble: string[]; state: "open" | "done"; summary: string; summaryMeta?: SummaryMeta | null; recap?: string | null; recapMeta?: SummaryMeta | null; background?: string; ambient?: string; origin?: "manual" | "generated"; order: number }
export interface ThreadSnapshot { id: string; scriptId: string; title: string; status: "open" | "advanced" | "resolved" | "abandoned"; note: string; relatedCharacters: string[] }
export interface FactSnapshot { id: string; scriptId: string; content: string; certainty: number; knownBy: string[] }
export interface LoreSnapshot { id: string; scriptId: string; title: string; content: string; keys: string[]; constant: boolean }
export interface LocationSnapshot { id: string; scriptId: string; name: string; description: string; exits: string[]; conditions: string[] }
export interface ScriptMeta { id: string; title: string; premise: string; intro?: string; cover?: string; playerCharacterId?: string; mode?: "director" | "immersive"; style: string; narratorTone: string; rules: string[] }
export interface ScriptListItem extends ScriptMeta { chapterCount: number; sceneCount: number; characterCount?: number }
export interface SummaryMeta { scope: "scene" | "chapter"; refId: string; kind: string; fromTurnId: string | null; toTurnId: string | null; fromSeq: number | null; toSeq: number | null; model: string; createdAt: string }
export type StageBlock = { kind: "narration"; text: string } | { kind: "dialogue"; characterId: string; text: string } | { kind: "action"; text: string };
export interface StateDiff { seq: number; op: string; characterId?: string; targetId?: string; kind: string; before: unknown; after: unknown; evidence?: string }
export interface TurnStateResult { status: string; eventSeq?: number; diff?: StateDiff[]; errors?: { code: string; message: string }[]; error?: string }
export interface TurnSnapshot { id: string; scriptId: string; branchId: string; sceneId: string; index: number; speaker: string; input: string; blocks: StageBlock[]; swipes?: StageBlock[][]; manifest: any; stateResult?: TurnStateResult | null; createdAt: string }
export interface BranchInfo { id: string; scriptId: string; name: string; fromSeq: number; parentBranchId?: string | null; createdAt: string }
export interface ScriptSnapshot { script: ScriptMeta; branchId: string; branchName?: string; mainBranchId?: string; branches?: BranchInfo[]; chapters: ChapterSnapshot[]; scenes: SceneSnapshot[]; characters: CharacterSnapshot[]; threads: ThreadSnapshot[]; facts: FactSnapshot[]; lore: LoreSnapshot[]; locations: LocationSnapshot[]; turns: TurnSnapshot[]; events: { seq: number; turnId: string | null; source: string; createdAt: string }[] }
export interface ModelSettingsPublic { baseUrl: string; stageModel: string; scribeModel: string; summaryModel: string; temperature: number; maxTokens?: number; reasoning?: string; hasApiKey: boolean }
export interface SuggestionOption { text: string; cost?: string }
export interface WrapHint { ready: boolean; reason: string; evidence?: string }
export interface WrapHintResult { hint: WrapHint; cached: boolean; count: number; maxHints: number; limitReached?: boolean; cooldown?: string }
export interface SceneDraftPayload { title: string; chapterId: string; locationId: string; time: string; mood: string; goal: string; entryCondition: string; exitCondition: string; cast: string[]; ensemble: string[] }
export interface ChapterDraftPayload { title: string; goal: string; synopsis: string }
export interface DirectorDraft { id: string; scriptId: string; kind: "scene" | "chapter"; status: string; payload: SceneDraftPayload | ChapterDraftPayload; source?: Record<string, unknown> | null; edited: boolean; createdAt: string; updatedAt: string }
export interface UserPersona { name?: string; address?: string; pronouns?: string; catchphrase?: string; petPeeves?: string; playPreferences?: string }
export interface InnerMonologue { id: string; scriptId: string; branchId: string; sceneId: string; characterId: string; text: string; createdAt: string }
export interface ConnectionTestResult { ok: boolean; latencyMs: number; models: string[]; message: string }
export interface RunTurnResult { status: string; turn: TurnSnapshot; diff: StateDiff[]; context: any; errors?: { code: string; message: string }[] }
