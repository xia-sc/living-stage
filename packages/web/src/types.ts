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
export interface ScriptMeta { id: string; title: string; premise: string; intro?: string; cover?: string; playerCharacterId?: string; mode?: "director" | "immersive"; style: string; narratorTone: string; rules: string[]; source?: "manual" | "demo" | "workshop"; tags?: string[]; workshop?: { draftVersion: number; draftId: string; seed: unknown; templateId?: string; model?: string; generatedAt?: string; edited: boolean; ending?: { text: string; goal?: string }; revealPlan?: { stage: string; text: string; chapterId?: string; sceneId?: string }[] }; authoring?: { version: number; draftId: string; importedAt?: string; notes?: string }; suggestionsEnabled?: boolean }
export interface ScriptListItem extends ScriptMeta { chapterCount: number; sceneCount: number; characterCount?: number }
export interface SummaryMeta { scope: "scene" | "chapter"; refId: string; kind: string; fromTurnId: string | null; toTurnId: string | null; fromSeq: number | null; toSeq: number | null; model: string; createdAt: string }
export type StageBlock = { kind: "narration"; text: string } | { kind: "dialogue"; characterId: string; text: string } | { kind: "action"; text: string };
export interface StateDiff { seq: number; op: string; characterId?: string; targetId?: string; kind: string; before: unknown; after: unknown; evidence?: string }
export interface TurnStateResult { status: string; eventSeq?: number; diff?: StateDiff[]; errors?: { code: string; message: string }[]; error?: string }
export type TurnInputPartKind = "character" | "action" | "narration" | "director";
export interface TurnInputPart { kind: TurnInputPartKind; characterId?: string; text: string }
export interface TurnSnapshot { id: string; scriptId: string; branchId: string; sceneId: string; index: number; speaker: string; input: string; inputParts?: TurnInputPart[]; blocks: StageBlock[]; swipes?: StageBlock[][]; manifest: any; stateResult?: TurnStateResult | null; createdAt: string }
export interface BranchInfo { id: string; scriptId: string; name: string; fromSeq: number; parentBranchId?: string | null; createdAt: string }
export interface ScriptSnapshot { script: ScriptMeta; branchId: string; branchName?: string; mainBranchId?: string; branches?: BranchInfo[]; chapters: ChapterSnapshot[]; scenes: SceneSnapshot[]; characters: CharacterSnapshot[]; threads: ThreadSnapshot[]; facts: FactSnapshot[]; lore: LoreSnapshot[]; locations: LocationSnapshot[]; turns: TurnSnapshot[]; events: { seq: number; turnId: string | null; source: string; createdAt: string }[] }
export interface ModelAssignment { providerId: string; model: string }
export interface ModelAssignments { stage: ModelAssignment; scribe: ModelAssignment; summary: ModelAssignment; assist: ModelAssignment; workshop?: ModelAssignment }
export interface PublicProviderSettings { id: string; label: string; protocol: string; baseUrl: string; defaultModels?: string[]; jsonMode?: boolean; reasoningMode?: "auto" | "off"; hasApiKey: boolean }
export interface ContextBudgetPlan { rules: number; scene: number; states: number; threads: number; perCharacter: number; maxCharacters: number; recent: number; summary: number; lore: number; total: number }
export interface ModelSettingsPublic {
  baseUrl: string; stageModel: string; scribeModel: string; summaryModel: string;
  temperature: number; maxTokens?: number; reasoning?: string; hasApiKey: boolean;
  activeProviderId: string; providers: PublicProviderSettings[]; assignments: ModelAssignments;
  contextBudget?: number;
  contextBudgetPlan?: ContextBudgetPlan;
}
export interface UiPreferences { theme: "night" | "paper"; lang: "zh" | "en"; suggestions: boolean; postprocess: boolean; colors: boolean; packagePersona: boolean; workshopModel: string; workshopCustomGenres: string[]; workshopCustomTones: string[]; railWidth: number | null }
export type AuthorInstallClient = "opencode" | "claude" | "cursor" | "dsh" | "magpie";
export interface AuthoringInstallAction { client: AuthorInstallClient; kind: "skill" | "mcp"; path: string; action: "created" | "updated" | "unchanged" | "skipped"; note?: string }
export interface AuthoringInstallClientStatus {
  skill: { path: string | null; status: "installed" | "outdated" | "missing" | "not-supported"; version?: string | null; latestVersion?: string };
  mcp: { path: string; status: "configured" | "outdated" | "missing" | "error"; error?: string };
}
export interface AuthoringInstallStatus {
  clients: Record<AuthorInstallClient, AuthoringInstallClientStatus>;
  skillVersion?: string;
  baseUrl: string; mcpUrl: string; transport: "http" | "stdio"; scope: "user" | "project";
  serverPath: string; skillSource: string;
}
export interface AuthoringInstallResult {
  install: { actions: AuthoringInstallAction[]; baseUrl: string; mcpUrl: string; transport: "http" | "stdio"; scope: "user" | "project"; dryRun: boolean };
  status: AuthoringInstallStatus;
}
export interface SuggestionOption { text: string; cost?: string }
export interface WrapHint { ready: boolean; reason: string; evidence?: string }
export interface WrapHintResult { hint: WrapHint; cached: boolean; count: number; maxHints: number; limitReached?: boolean; cooldown?: string }
export interface SceneDraftPayload { title: string; chapterId: string; locationId: string; time: string; mood: string; goal: string; entryCondition: string; exitCondition: string; cast: string[]; ensemble: string[] }
export interface ChapterDraftPayload { title: string; goal: string; synopsis: string }
export interface DirectorDraft { id: string; scriptId: string; kind: "scene" | "chapter"; status: string; payload: SceneDraftPayload | ChapterDraftPayload; source?: Record<string, unknown> | null; edited: boolean; createdAt: string; updatedAt: string }
export interface UserPersona { name?: string; address?: string; pronouns?: string; catchphrase?: string; petPeeves?: string; playPreferences?: string; personality?: string; background?: string; autoPlayerCharacter?: boolean }
export interface InnerMonologue { id: string; scriptId: string; branchId: string; sceneId: string; characterId: string; text: string; createdAt: string }
export interface ConnectionTestResult { ok: boolean; latencyMs: number; models: string[]; message: string }
export interface RunTurnResult { status: string; turn: TurnSnapshot; diff: StateDiff[]; context: any; errors?: { code: string; message: string }[] }

// ---- M4 剧本工坊（草案 JSON 与 server / engine 同构） ----
export type WorkshopSection = "public" | "cast" | "scene" | "hidden" | "all";
export type WorkshopLength = "one_chapter_one_scene" | "two_chapter_arc";
export type WorkshopBeat = "hook" | "setup" | "turn" | "climax" | "resolution";
export type WorkshopArcStage = "setup" | "rising" | "turn" | "climax" | "resolution";
export interface WorkshopSeed { idea: string; genres: string[]; tones: string[]; length: WorkshopLength; rating: "all" | "teen"; language: "zh" | "en" }
export interface WorkshopLocationDraft { ref: string; name: string; description: string }
export interface WorkshopCastDraft { ref: string; name: string; role: string; publicBio: string; personality: string; speechStyle: string; tier: "lead" | "recurring" | "arc" | "bit"; playable: boolean; initialLocationRef: string; mood: string; goals: string[]; inventory: string[]; onstage: boolean }
export interface WorkshopSceneDraft { ref: string; title: string; locationRef: string; time: string; mood: string; beat: WorkshopBeat; goal: string; entryCondition: string; exitCondition: string; onstageRefs: string[]; ensemble: string[] }
export interface WorkshopChapterDraft { ref: string; title: string; goal: string; synopsis: string; arcStage: WorkshopArcStage; scenes: WorkshopSceneDraft[] }
export interface WorkshopLoreDraft { ref: string; title: string; content: string; keys: string[]; constant: boolean }
export interface WorkshopPublicFactDraft { ref: string; content: string; certainty: number }
export interface WorkshopPublicDraft { title: string; premise: string; intro: string; tags: string[]; style: string; narratorTone: string; rules: string[]; locations: WorkshopLocationDraft[]; cast: WorkshopCastDraft[]; chapters: WorkshopChapterDraft[]; starterLore: WorkshopLoreDraft[]; starterFacts: WorkshopPublicFactDraft[] }
export interface WorkshopHiddenFactDraft { ref: string; content: string; certainty: number; knownByRefs: string[] }
export interface WorkshopThreadDraft { ref: string; title: string; status: "open" | "advanced" | "resolved" | "abandoned"; note: string; relatedRefs: string[] }
export interface WorkshopSecretDraft { ref: string; subjectRef: string; text: string; knownByRefs: string[] }
export interface WorkshopRevealDraft { stage: string; text: string; chapterRef?: string; sceneRef?: string }
export interface WorkshopEndingDraft { text: string; goal?: string }
export interface WorkshopHiddenDraft { facts: WorkshopHiddenFactDraft[]; threads: WorkshopThreadDraft[]; secrets: WorkshopSecretDraft[]; revealPlan: WorkshopRevealDraft[]; ending?: WorkshopEndingDraft }
export interface WorkshopDraft { version: 2; draftId: string; seed: WorkshopSeed; public: WorkshopPublicDraft; hidden: WorkshopHiddenDraft }
export interface WorkshopChecks { isolation: boolean; references: boolean; scene: boolean; cast: boolean; knowledge: boolean; arc: boolean }
export interface WorkshopValidationResult { ok: boolean; errors: string[]; warnings: string[]; publicLeak: boolean; checks: WorkshopChecks }
export interface WorkshopDrawResult { draft: WorkshopDraft; warnings: string[] }
export interface WorkshopPublishResult { scriptId: string; branchId: string; firstChapterId: string; firstSceneId: string; chapterCount?: number; sceneCount?: number; warnings?: string[] }
