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

/** A note that declares itself a card with `sr_status` but carries no `sr_id`. It stays out of every queue until the user registers it. */
export interface UnregisteredCard {
  readonly path: string;
  readonly title: string;
  readonly status: CardStatus;
}

export interface CardRecord {
  /** `sr_id`: the card's identity. It survives moving or renaming the note, and the review log is attributed to it. */
  readonly id: string;
  readonly createdAt?: number;
  readonly modifiedAt?: number;
  readonly path: string;
  readonly title: string;
  readonly status: CardStatus;
  readonly fsrs: FsrsCardState | null;
  readonly fsrsError?: string;
  /** Raw compact `sr_log` frontmatter string, parsed lazily when opening Insights. */
  readonly rawLog?: string;
  readonly note?: string;
  readonly priority?: 'high';
  readonly retentionOverride?: number;
  readonly questionOverride?: string;
  readonly tags: readonly string[];
  readonly projects?: readonly string[];
  /** Same memberships with resolved wikilinks kept for new cards. */
  readonly projectValues?: readonly string[];
  readonly links: readonly string[];
  /** Normalized scalar/list frontmatter, excluding scheduling fields (sr_*). */
  readonly properties?: Readonly<Record<string, string | readonly string[]>>;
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
  /** The note has no question of its own; its title stands in. Such a card is not ready to review. */
  readonly questionFromTitle: boolean;
}

export interface HeadingAliases {
  readonly question: readonly string[];
  readonly answer: readonly string[];
  readonly hint: readonly string[];
  readonly keyPoints: readonly string[];
}

export interface ScopeRule {
  readonly projects?: readonly string[];
  readonly links?: readonly string[];
  readonly tags?: readonly string[];
  readonly pathPrefixes?: readonly string[];
  readonly properties?: Readonly<Record<string, string>>;
}

export interface TopicCardSeed {
  readonly projects?: readonly string[];
  readonly tags?: readonly string[];
  readonly links?: readonly string[];
  readonly folder?: string;
  readonly properties?: Readonly<Record<string, string>>;
}

export interface TopicCardAssignment {
  readonly alreadyMatches: boolean;
  readonly projects: readonly string[];
  readonly tags: readonly string[];
  readonly links: readonly string[];
  readonly properties: Readonly<Record<string, string>>;
  readonly targetFolder?: string;
}

export interface SavedScope {
  readonly id: string;
  readonly name: string;
  readonly rule: ScopeRule;
  readonly priority: FocusPriority;
  readonly desiredRetention?: number;
  readonly paused: boolean;
}

export type AdHocScope =
  | { readonly kind: 'project'; readonly project: string }
  | { readonly kind: 'all' }
  | { readonly kind: 'saved'; readonly scopeId: string }
  | { readonly kind: 'link'; readonly target: string }
  | { readonly kind: 'tag'; readonly tag: string };

/** What groups the cards of a topic. */
export type TopicOrigin = 'project' | 'tag' | 'link' | 'custom';

export interface TopicSummary {
  readonly id: string;
  readonly kind: Exclude<AdHocScope['kind'], 'all'>;
  /** A saved scope that mirrors one tag or note keeps that origin. */
  readonly origin: TopicOrigin;
  readonly label: string;
  /** Tags whose cards all belong to this note, shown as chips instead of separate topics. */
  readonly mergedTags?: readonly string[];
  readonly dueCount: number;
  readonly newCount: number;
  readonly activeCount: number;
  readonly paused: boolean;
  readonly priority: FocusPriority;
  readonly desiredRetention?: number;
}

export type SessionBudget =
  | { readonly kind: 'unlimited' }
  | { readonly kind: 'count'; readonly limit: number }
  | { readonly kind: 'minutes'; readonly limit: number };

export interface QueuedCard {
  readonly card: CardRecord;
  readonly effectiveRetention: number;
  readonly priority: FocusPriority;
  readonly isNew: boolean;
  readonly isShortTermDue: boolean;
  readonly retrievability: number;
  readonly urgencyScore: number;
}

export interface QueueBuildResult {
  readonly items: readonly QueuedCard[];
  readonly dueReviewCount: number;
  readonly shortTermCount: number;
  readonly newCardCount: number;
  readonly overdueReviewCount: number;
  readonly pausedCount: number;
}

export interface RescheduleMove {
  readonly cardPath: string;
  readonly title: string;
  readonly previousDue: string;
  readonly nextDue: string;
  readonly dayOffset: number;
  readonly priority: FocusPriority;
}

export interface RescheduleDayBucket {
  readonly dayOffset: number;
  readonly dateLabel: string;
  readonly cards: readonly RescheduleMove[];
}

export interface ReschedulePlan {
  readonly scope?: AdHocScope;
  readonly moves: readonly RescheduleMove[];
  readonly buckets: readonly RescheduleDayBucket[];
  readonly totalOverdue: number;
  readonly dailyCap: number;
  readonly totalDays: number;
}

export interface ContextLink {
  readonly path: string;
  readonly title: string;
  readonly relation: 'outgoing' | 'backlink';
}

export interface ReviewLogEntry {
  readonly ts: string;
  /** `sr_id` of the card owning this review record. */
  readonly cardId: string;
  readonly rating: ReviewGrade;
  readonly state: FsrsLearningState;
  readonly elapsedDays: number;
  readonly scheduledDays: number;
  readonly durationMs?: number;
}

export type CardLogEntry = Omit<ReviewLogEntry, 'cardId'>;

export const SWIPE_ACTIONS = ['off', 'reveal', 'expand', 'hint', 'skip', 'rewrite'] as const;
export type SwipeAction = typeof SWIPE_ACTIONS[number];

export interface RecraftSettings {
  readonly openOnStartup: boolean;
  readonly hideLogProperty: boolean;
  readonly swipeLeft: SwipeAction;
  readonly swipeRight: SwipeAction;
  readonly browseSwipe: 'normal' | 'reverse' | 'off';
  readonly previousWeights: readonly number[] | null;
  readonly excludedFolders: readonly string[];
  readonly defaultCardFolder: string;
  readonly cardTemplate: 'simple' | 'layered';
  readonly defaultCardStatus: 'active' | 'draft';
  readonly inheritSourceMetadata: boolean;
  readonly linkSource: boolean;
  readonly desiredRetention: number;
  readonly maximumInterval: number;
  readonly enableFuzz: boolean;
  readonly enableShortTerm: boolean;
  readonly learningSteps: readonly string[];
  readonly relearningSteps: readonly string[];
  readonly dayRolloverHour: number;
  readonly leechThreshold: number;
  readonly leechStep: number;
  readonly vacationMode: boolean;
  readonly vacationStartedAt: string | null;
  readonly dailyRescheduleCap: number;
  readonly newCardInterleaveRatio: number;
  readonly customWeights: readonly number[] | null;
  readonly headingAliases: HeadingAliases;
  readonly projectField: string;
  readonly currentProject: string;
  readonly copyCurrentProject: boolean;
  readonly favorites: readonly string[];
  readonly savedScopes: readonly SavedScope[];
}

export const DEFAULT_HEADING_ALIASES: HeadingAliases = {
  question: ['问题', 'question', 'q'],
  answer: ['答案', 'answer', 'a'],
  hint: ['提示', '线索', 'hint', 'clue'],
  keyPoints: ['要点', '核心要点', 'key points', 'keypoints', 'checklist'],
};

export const DEFAULT_SETTINGS: RecraftSettings = {
  openOnStartup: false,
  hideLogProperty: true,
  excludedFolders: ['Private', 'Templates'],
  defaultCardFolder: 'Cards',
  cardTemplate: 'simple',
  defaultCardStatus: 'active',
  inheritSourceMetadata: true,
  linkSource: true,
  desiredRetention: 0.9,
  maximumInterval: 36500,
  enableFuzz: true,
  enableShortTerm: true,
  learningSteps: ['1m', '10m'],
  relearningSteps: ['10m'],
  dayRolloverHour: 4,
  leechThreshold: 4,
  leechStep: 2,
  vacationMode: false,
  vacationStartedAt: null,
  dailyRescheduleCap: 15,
  newCardInterleaveRatio: 4,
  customWeights: null,
  previousWeights: null,
  swipeLeft: 'reveal',
  swipeRight: 'hint',
  browseSwipe: 'normal',
  headingAliases: DEFAULT_HEADING_ALIASES,
  projectField: 'project', currentProject: '', copyCurrentProject: false, favorites: [],
  savedScopes: [],
};
