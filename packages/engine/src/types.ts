// engine 类型：纯类型声明，无运行时依赖。所有状态以事件流投影为准。
export type CharacterAliveStatus = "alive" | "injured" | "unconscious" | "dead" | "missing";
export type Stance = "ally" | "friendly" | "neutral" | "wary" | "hostile";
export interface Relationship { target: string; stance: Stance; trust: number }
export interface CharacterState {
  id: string;
  aliveStatus: CharacterAliveStatus;
  locationId: string;
  mood: string;
  goals: string[];
  conditions: string[];
  inventory: string[];
  relationships: Relationship[];
  /** 该角色知道的事实 id（不复制事实全文） */
  knows: string[];
  lastChangedSeq: number;
}
export type CharacterTier = "lead" | "recurring" | "arc" | "bit";
export type CharacterScope = "script" | "chapter" | "scene";
export type CharacterLifecycle = "planned" | "active" | "archived";
/** 人物表元数据（静态；动态状态仍由 CharacterState 承载） */
export interface CharacterMeta {
  id: string; scriptId: string; name: string; profile: Record<string, unknown>;
  tier: CharacterTier; scope: CharacterScope; scopeRef: string | null; lifecycle: CharacterLifecycle;
  aliases: string[]; purpose: string; relatedThreads: string[];
  firstSeenSeq: number | null; lastSeenSeq: number | null;
  /** M3-10 角色头像 / 立绘（可选；png/jpeg/webp/gif base64 data URL ≤2MB）；空串无 */ avatar?: string;
}
export interface SummaryMeta {
  scope: "scene" | "chapter";
  refId: string;
  kind: string;
  fromTurnId: string | null;
  toTurnId: string | null;
  fromSeq: number | null;
  toSeq: number | null;
  model: string;
  createdAt: string;
}

/** M3 建议 4：用户档案（跨剧本的「你」）；全部字段可选，空 = 未设置。
 * autoPlayerCharacter：剧本里出现名字恰为 {{USER}} 的人物时，导入是否默认把 ta 设为「我的角色」（默认关）。 */
export interface UserPersona {
  name?: string; address?: string; pronouns?: string; catchphrase?: string; petPeeves?: string; playPreferences?: string;
  personality?: string; background?: string; autoPlayerCharacter?: boolean;
}
export interface WorkshopMeta { draftVersion: number; draftId: string; seed: unknown; templateId?: string; model?: string; generatedAt?: string; edited: boolean; ending?: { text: string; goal?: string }; revealPlan?: { stage: string; text: string; chapterId?: string; sceneId?: string }[] }
/** Authoring Draft ref → 内部 id 映射（增量更新时保留同 ref 实体 id；随 .lspkg 往返） */
export interface AuthoringRefMap {
  characters?: Record<string, string>;
  locations?: Record<string, string>;
  chapters?: Record<string, string>;
  scenes?: Record<string, string>;
  lore?: Record<string, string>;
  threads?: Record<string, string>;
  facts?: Record<string, string>;
}
/** 外部 Agent Authoring Draft 导入记录（不参与游玩；随 .lspkg 导出；draftId 用于导入幂等） */
export interface AuthoringMeta { version: number; draftId: string; importedAt?: string; updatedAt?: string; notes?: string; refs?: AuthoringRefMap }
export interface ScriptMeta {
  id: string; title: string; premise: string; intro?: string;
  /** 首页卡片封面图：png/jpeg/webp/gif 的 base64 data URL（≤2MB）；缺省/空串时用渐变色块 */ cover?: string;
  /** 我的角色：只有用户本人能在「本轮说者」中扮演它，主演出与场记不得替 ta 发言或做决定；未设置则不启用 */ playerCharacterId?: string;
  /** M2-4 剧本类型：director = 导演剧本（现玩法，缺省）、immersive = 沉浸剧本（以「我的角色」为中心，默认我的视角）；仅类型元数据，不影响既有数据与事件 */ mode?: "director" | "immersive";
  style: string; narratorTone: string; rules: string[];
  /** M4 来源：manual 缺省 / demo 演示 / workshop 剧本工坊（不用 origin，避免与章 / 场 origin 混淆） */ source?: "manual" | "demo" | "workshop";
  /** M4 题材 / 基调标签 */ tags?: string[];
  /** 单个剧本的行动建议开关：false = 本剧本关闭（缺省/true = 开启；仍受全局设置「行动建议」约束） */ suggestionsEnabled?: boolean;
  /** M4 剧本工坊来源记录（不参与游玩；随 .lspkg 导出；draftId 用于发布幂等查重） */ workshop?: WorkshopMeta;
  /** 外部 Agent Authoring Draft 导入记录（不参与游玩；随 .lspkg 导出；draftId 用于导入幂等） */ authoring?: AuthoringMeta;
}
export interface ChapterMeta { id: string; scriptId: string; title: string; goal: string; synopsis: string; state: "open" | "done"; summary: string; summaryMeta?: SummaryMeta | null; /** M3-10 章幕背景（preset:… 或图片 data URL）；空 = 无 */ background?: string; /** M3-A 动态章节导演：来源 manual = 手动创建，generated = 草案确认生成 */ origin?: "manual" | "generated" }
export interface SceneMeta {
  id: string; scriptId: string; chapterId: string; title: string; locationId: string;
  time: string; mood: string; goal: string; entryCondition: string; exitCondition: string;
  cast: string[]; ensemble?: string[]; state: "open" | "done"; summary: string; summaryMeta?: SummaryMeta | null; order: number;
  /** M3-10 场头背景（preset:… 或图片 data URL）；空 = 无 */ background?: string; /** M3-10 场次环境音（"" = 关；fog / rain / drone = 内置合成） */ ambient?: string; /** M3-A 动态章节导演：来源 manual / generated */ origin?: "manual" | "generated";
}
export interface LocationMeta { id: string; name: string; description: string; exits: string[]; conditions: string[] }
export interface LoreEntry { id: string; scriptId: string; title: string; content: string; keys: string[]; constant: boolean }
export interface ThreadMeta { id: string; scriptId: string; title: string; status: "open" | "advanced" | "resolved" | "abandoned"; relatedCharacters: string[]; note: string }
export interface FactMeta { id: string; scriptId: string; content: string; certainty: number; sourceTurnId: string | null }
export type EventSource = "model" | "user" | "system";
export type Delta =
  | { op: "move"; characterId: string; toLocationId: string }
  | { op: "setMood"; characterId: string; mood: string }
  | { op: "setAliveStatus"; characterId: string; status: CharacterAliveStatus }
  | { op: "addCondition"; characterId: string; condition: string }
  | { op: "removeCondition"; characterId: string; condition: string }
  | { op: "addGoal"; characterId: string; goal: string }
  | { op: "removeGoal"; characterId: string; goal: string }
  | { op: "addItem"; characterId: string; item: string }
  | { op: "removeItem"; characterId: string; item: string }
  | { op: "setRelationship"; characterId: string; targetId: string; stance: Stance; trust: number }
  | { op: "removeRelationship"; characterId: string; targetId: string }
  | { op: "learnFact"; characterId: string; factId: string }
  | { op: "forgetFact"; characterId: string; factId: string }
  | { op: "introduceCharacter"; characterId: string; locationId: string; purpose?: string; name?: string; role?: string }
  | { op: "recallCharacter"; characterId: string; locationId: string }
  | { op: "addFact"; factId: string; content: string; certainty: number }
  | { op: "removeFact"; factId: string }
  | { op: "addThread"; threadId: string; status?: ThreadMeta["status"]; note?: string }
  | { op: "removeThread"; threadId: string }
  | { op: "addLocation"; locationId: string }
  | { op: "advanceThread"; threadId: string; status: ThreadMeta["status"]; note?: string };
export interface DeltaOperation { id: string; op: Delta; /** 模型操作须给出正文依据 */ evidence?: string }
export interface EventRecord {
  seq: number; scriptId: string; branchId: string; turnId: string | null;
  source: EventSource; operations: DeltaOperation[]; evidence?: string; createdAt: string;
}
export type StageBlock =
  | { kind: "narration"; text: string }
  | { kind: "dialogue"; characterId: string; text: string }
  | { kind: "action"; text: string };
/** 多段输入：用户在一轮里同时提交的角色 / 动作环境 / 旁白 / 导演指令段 */
export type TurnInputPartKind = "character" | "action" | "narration" | "director";
export interface TurnInputPart { kind: TurnInputPartKind; characterId?: string; text: string }
export interface TurnRecord {
  id: string; scriptId: string; branchId: string; sceneId: string; index: number;
  /** "director" | "narrator" | "multi" | 角色 id */
  speaker: string; input: string; /** 多段输入（缺省 = 旧版单段输入）；character 段带 characterId */ inputParts?: TurnInputPart[]; blocks: StageBlock[]; /** swipe 备选（不含当前正文） */ swipes?: StageBlock[][]; manifest: unknown; stateResult?: unknown; createdAt: string;
}
export interface BranchMeta { id: string; scriptId: string; name: string; fromSeq: number; parentBranchId?: string | null; createdAt: string }
