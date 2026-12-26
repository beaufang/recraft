import type { ExpectedCardStatus } from '../obsidian/frontmatter';
import type { App, WorkspaceLeaf } from 'obsidian';
import type {
  AdHocScope, CardRecord, CardStatus, ContextLink, FsrsCardState, RecraftSettings,
  ReschedulePlan, ReviewGrade, ReviewOutcome, SessionBudget,
} from '../core';

export type WorkspaceTab = 'hub' | 'browse' | 'review' | 'drafts' | 'rewrite';

export interface BrowseFilter {
  topic?: string;
  status?: CardStatus | 'due' | 'short' | 'new';
}

export interface NavigationRequest {
  tab: WorkspaceTab;
  panel?: 'scope' | 'reschedule';
}

export interface SubmitReviewInput {
  cardPath: string;
  grade: ReviewGrade;
  previous: FsrsCardState | null;
  effectiveRetention: number;
  durationMs: number;
}

export interface RecraftViewHost {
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
  updateCardStatus(cardPath: string, status: CardStatus, note?: string, expected?: ExpectedCardStatus): Promise<boolean>;
  applySmoothReschedule(plan: ReschedulePlan): Promise<number>;
  openCardForEdit(cardPath: string): Promise<void>;
  openInternalLink(href: string, sourcePath: string): Promise<void>;
  openOriginal(cardPath: string): Promise<void>;
  openContextNote(notePath: string): Promise<void>;
  createCard(): void;
  copyAiSpec(): Promise<void>;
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
  scope: AdHocScope;
  label: string;
  budget: SessionBudget;
}
