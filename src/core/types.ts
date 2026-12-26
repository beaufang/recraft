export const CARD_STATUSES = ['draft', 'active', 'paused', 'rewrite', 'graduated'] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];

export const FSRS_LEARNING_STATES = ['new', 'learning', 'review', 'relearning'] as const;
export type FsrsLearningState = (typeof FSRS_LEARNING_STATES)[number];

export type ReviewGrade = 1 | 2 | 3 | 4;

export type FocusPriority = 'high' | 'normal' | 'low';

export interface FsrsCardState {
  readonly due: string;
  readonly state: FsrsLearningState;
  readonly stability: number;
  readonly difficulty: number;
  readonly reps: number;
  readonly lapses: number;
  readonly lastReview: string;
  readonly learningStep?: number;
}

export interface CardRecord {
  readonly path: string;
  readonly title: string;
  readonly status: CardStatus;
  readonly fsrs: FsrsCardState | null;
  readonly note?: string;
  readonly retentionOverride?: number;
  readonly questionOverride?: string;
  readonly tags: readonly string[];
  readonly links: readonly string[];
}

export interface RevealSection {
  readonly heading: string | null;
  readonly content: string;
}

export interface ParsedCard {
  readonly question: string;
  readonly hint: string | null;
  readonly keyPoints: readonly string[];
  readonly sections: readonly RevealSection[];
  readonly hasExplicitSplit: boolean;
}

export interface HeadingAliases {
  readonly question: readonly string[];
  readonly answer: readonly string[];
  readonly hint: readonly string[];
  readonly keyPoints: readonly string[];
}

export interface ScopeRule {
  readonly links?: readonly string[];
  readonly tags?: readonly string[];
  readonly pathPrefixes?: readonly string[];
}

export interface SavedScope {
  readonly id: string;
  readonly name: string;
  readonly rule: ScopeRule;
  readonly priority: FocusPriority;
  readonly desiredRetention?: number;
  readonly paused: boolean;
}

export interface ReviewLogEntry {
  readonly ts: string;
  readonly cardPath: string;
  readonly rating: ReviewGrade;
  readonly state: FsrsLearningState;
  readonly elapsedDays: number;
  readonly scheduledDays: number;
  readonly durationMs?: number;
}

export interface RecraftSettings {
  readonly excludedFolders: readonly string[];
  readonly defaultCardFolder: string;
  readonly desiredRetention: number;
  readonly maximumInterval: number;
  readonly enableFuzz: boolean;
  readonly enableShortTerm: boolean;
  readonly learningSteps: readonly string[];
  readonly relearningSteps: readonly string[];
  readonly dayRolloverHour: number;
  readonly leechThreshold: number;
  readonly customWeights: readonly number[] | null;
  readonly headingAliases: HeadingAliases;
  readonly savedScopes: readonly SavedScope[];
}

export const DEFAULT_HEADING_ALIASES: HeadingAliases = {
  question: ['问题', 'question', 'q'],
  answer: ['答案', 'answer', 'a'],
  hint: ['提示', '线索', 'hint', 'clue'],
  keyPoints: ['要点', '核心要点', 'key points', 'keypoints', 'checklist'],
};

export const DEFAULT_SETTINGS: RecraftSettings = {
  excludedFolders: ['Private', 'Templates'],
  defaultCardFolder: 'Cards',
  desiredRetention: 0.9,
  maximumInterval: 36500,
  enableFuzz: true,
  enableShortTerm: true,
  learningSteps: ['1m', '10m'],
  relearningSteps: ['10m'],
  dayRolloverHour: 4,
  leechThreshold: 4,
  customWeights: null,
  headingAliases: DEFAULT_HEADING_ALIASES,
  savedScopes: [],
};
