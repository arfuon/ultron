export type MemoryCategory =
  | "name"
  | "goals"
  | "preferences"
  | "people"
  | "tasks"
  | "meeting_notes"
  | "other";

export interface MemoryItem {
  id: string;
  category: MemoryCategory;
  key: string;
  value: string;
  source: "auto" | "manual" | "meeting";
  updatedAt: string;
}

export interface GroundingSource {
  title: string;
  url: string;
}

export interface CalendarDraft {
  summary: string;
  startIso: string;
  endIso: string;
  description?: string;
  status?: "pending" | "created" | "needs_scope" | "error";
  htmlLink?: string;
  error?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  sources?: GroundingSource[];
  calendarAction?: CalendarDraft | null;
  savedMemoriesCount?: number;
}

export interface CalendarEventItem {
  id: string;
  summary: string;
  start: string;
  end: string;
  location?: string;
  htmlLink?: string;
  attendeesCount?: number;
}

export interface YouTubeChannelStats {
  channelId: string;
  title: string;
  customUrl?: string;
  thumbnailUrl?: string;
  subscriberCount: string;
  viewCount: string;
  videoCount: string;
}

export interface YouTubeVideoItem {
  videoId: string;
  title: string;
  publishedAt: string;
  thumbnailUrl?: string;
  viewCount: string;
  likeCount: string;
  commentCount: string;
}

export interface YouTubeCommentItem {
  commentId: string;
  threadId: string;
  videoId: string;
  videoTitle?: string;
  authorDisplayName: string;
  authorProfileImageUrl?: string;
  textDisplay: string;
  likeCount: number;
  publishedAt: string;
  suggestedReply?: string;
}

export interface YouTubeVideoIdea {
  title: string;
  hook: string;
  angle: string;
}

export interface MeetingActionItem {
  task: string;
  owner?: string;
  due?: string;
}

export interface MeetingSummary {
  id: string;
  title: string;
  summary: string;
  keyDecisions: string[];
  actionItems: MeetingActionItem[];
  transcript: string;
  createdAt: string;
}

export interface GoogleAuthStatus {
  connected: boolean;
  email?: string;
  name?: string;
  picture?: string;
  scopes: string[];
  hasCalendarRead: boolean;
  hasCalendarWrite: boolean;
  hasYouTubeRead: boolean;
  hasYouTubeWrite: boolean;
}

export interface MorningBriefResponse {
  generatedAt: string;
  disclaimer: string;
  calendarSummary: string;
  youtubeSummary: string;
  marketBrief: string;
  fullSpokenBrief: string;
  sources: GroundingSource[];
  calendarEvents: CalendarEventItem[];
  youtubeStats: YouTubeChannelStats | null;
  watchlist: string[];
}
