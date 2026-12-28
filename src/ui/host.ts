import type { CardSpecMode } from '../obsidian/ai-spec';
import type { ExpectedCardStatus } from '../obsidian/frontmatter';
import type { App, WorkspaceLeaf } from 'obsidian';
import type {
  AdHocScope, FitRequest, FitResult, ReviewHistory, CardRecord, CardStatus, ContextLink, FsrsCardState, IdConflict, RecraftSettings,
  ReschedulePlan, ReviewGrade, ReviewOutcome, ScopeRule, SessionBudget, TopicCardSeed, UnregisteredCard,
} from '../core';

export type WorkspaceTab = 'hub' | 'insights' | 'browse' | 'review' | 'drafts' | 'rewrite';

export interface BrowseFilter {
  topic?: string;
  status?: CardStatus | 'due' | 'short' | 'new';
  path?: string;
  single?: boolean;
}

export interface NavigationRequest {
  project?: string;
  cardPath?: string;
  tab: WorkspaceTab;
  panel?: 'scope' | 'reschedule';
}

export interface TopicAddTarget {
  readonly label: string;
  readonly scope: AdHocScope;
  readonly rule: ScopeRule;
  readonly projectValue?: string;
}

export interface AddCardsToTopicOptions {
  readonly allowMove?: boolean;
  readonly projectValue?: string;
}

export interface AddCardsToTopicResult {
  readonly added: number;
  readonly moved: number;
  readonly skipped: number;
  readonly failed: number;
}

export interface SubmitReviewInput {
  cardPath: string;
  grade: ReviewGrade;
  previous: FsrsCardState | null;
  effectiveRetention: number;
  durationMs: number;
}

export interface UndoReviewInput {
  cardPath: string;
  cardId: string;
  previous: FsrsCardState | null;
  expected: FsrsCardState;
}

export interface RecraftViewHost {
  readHistory(): Promise<ReviewHistory>;
  train?: (request: FitRequest, signal: AbortSignal) => Promise<FitResult>;
  getSettings(): RecraftSettings;
  updateSettings(patch: Partial<RecraftSettings>): Promise<boolean>;
  getCards(): readonly CardRecord[];
  getContentRevision(): number;
  getCardRevision(path: string): number;
  getContextRevision(): number;
  getViewLeaf(): WorkspaceLeaf;
  readCardMarkdown(cardPath: string): Promise<string | null>;
  readSourceExcerpt(path: string): Promise<string | null>;
  resolveContextLinks(cardPath: string): ContextLink[];
  submitReview(input: SubmitReviewInput): Promise<ReviewOutcome | null>;
  undoReview?(input: UndoReviewInput): Promise<boolean>;
  toggleCardPriority(card: CardRecord): Promise<void>;
  updateCardStatus(cardPath: string, status: CardStatus, note?: string, expected?: ExpectedCardStatus): Promise<boolean>;
  applySmoothReschedule(plan: ReschedulePlan): Promise<number>;
  openCardForEdit(cardPath: string): Promise<void>;
  openInternalLink(href: string, sourcePath: string): Promise<void>;
  openOriginal(cardPath: string): Promise<void>;
  openContextNote(notePath: string): Promise<void>;
  createCard(project?: string): void;
  createCardForTopic?(seed: TopicCardSeed): void;
  addCardsToTopic?(
    paths: readonly string[], rule: ScopeRule, options?: AddCardsToTopicOptions,
  ): Promise<AddCardsToTopicResult>;
  copyAiSpec(mode?: CardSpecMode): Promise<void>;
  /** Notes that call themselves cards but have no `sr_id` yet. */
  getUnregisteredCards(): readonly UnregisteredCard[];
  /** Groups of cards that share one `sr_id`. */
  getIdConflicts(): readonly IdConflict[];
  /** Gives each note a fresh identity. */
  registerCards(paths: readonly string[]): Promise<number>;
  /** Gives one card a fresh identity so it stops sharing another card's. */
  renewCardId(path: string): Promise<boolean>;
}

export interface WorkspaceProps {
  app: App;
  host: RecraftViewHost;
  cards: readonly CardRecord[];
  settings: RecraftSettings;
  contentRevision: number;
  contextRevision: number;
}

export interface SessionOptions {
  selection?: ReadonlyMap<string, string>;
  scope: AdHocScope;
  label: string;
  budget: SessionBudget;
}
