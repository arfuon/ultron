export type VoiceGender = "male" | "female";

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
  embedding?: number[];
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

export interface ReminderItem {
  id: string;
  title: string;
  dueAtIso: string;
  leadMinutes: number;
  source: "task" | "calendar" | "manual";
  notified?: boolean;
  completed?: boolean;
  cloudScheduled?: boolean;
  qstashMessageId?: string;
}

export interface WebPushSubscriptionPayload {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface ReminderSettings {
  enabled: boolean;
  speakAlerts: boolean;
  callAlerts?: boolean;
  twilioCallEnabled?: boolean;
  phoneNumber?: string;
  defaultLeadMinutes: number;
}

export type AttachmentKind = "image" | "document" | "audio" | "video" | "text";

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: AttachmentKind;
  dataBase64?: string;
  textContent?: string;
  previewUrl?: string;
}

export type DocumentFormat = "pdf" | "docx" | "pptx";

export interface DocumentTableSpec {
  headers: string[];
  rows: string[][];
}

export interface DocumentSectionSpec {
  heading?: string;
  body?: string;
  bullets?: string[];
  table?: DocumentTableSpec;
  callout?: string;
}

export interface DocxStyleTemplate {
  accentHex?: string;
  headerBgHex?: string;
  headerTagline?: string;
  footerText?: string;
  fontFamily?: string;
  hideDefaultBrandBanner?: boolean;
}

export interface DocumentDraftSpec {
  format: DocumentFormat;
  filename: string;
  title: string;
  subtitle?: string;
  author?: string;
  sections: DocumentSectionSpec[];
  styleTemplate?: DocxStyleTemplate;
  downloadToken?: string;
}

export interface RagChunk {
  id: string;
  index: number;
  heading?: string;
  text: string;
  embedding?: number[];
}

export interface RagDocument {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  charCount: number;
  styleTemplate?: DocxStyleTemplate;
  chunks: RagChunk[];
  createdAtIso: string;
}

export interface RagSearchHit {
  docId: string;
  docTitle: string;
  fileName: string;
  heading?: string;
  text: string;
  score: number;
  styleTemplate?: DocxStyleTemplate;
}

export interface ChatRagEntry {
  id: string;
  userText: string;
  assistantText: string;
  summaryText: string;
  createdAtIso: string;
  embedding?: number[];
}

export interface ChatRagHit {
  id: string;
  summaryText: string;
  createdAtIso: string;
  score: number;
}

export interface UiDesignSpec {
  title: string;
  summary: string;
  viewport: "mobile" | "desktop";
  htmlCode: string;
}

export type PcActionKind =
  | "open_app"
  | "open_url"
  | "close_app"
  | "open_folder"
  | "wait"
  | "volume"
  | "brightness"
  | "media"
  | "window"
  | "type_text"
  | "screenshot"
  | "lock"
  | "sleep"
  | "system_stats"
  | "list_windows"
  | "find_file"
  | "mouse_move"
  | "mouse_click"
  | "mouse_drag"
  | "highlight_box"
  | "focus_window"
  | "hotkey"
  | "ui_click";

export interface PcControlSpec {
  kind: PcActionKind;
  target?: string;
  value?: string;
  numericValue?: number;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  width?: number;
  height?: number;
  button?: "left" | "right" | "double";
  label?: string;
  keys?: string;
}

export interface PcUiElement {
  name: string;
  role: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PcScreenSnapshot {
  imageBase64: string;
  width: number;
  height: number;
  cursorX: number;
  cursorY: number;
  activeWindow: string;
  uiElements: PcUiElement[];
}

export type AndroidActionKind =
  | "open_app"
  | "open_url"
  | "wait"
  | "back"
  | "home"
  | "recents"
  | "notifications"
  | "quick_settings"
  | "lock"
  | "screenshot"
  | "power_dialog"
  | "scroll"
  | "swipe"
  | "tap_text"
  | "ui_click"
  | "tap_xy"
  | "type_text"
  | "flashlight"
  | "volume"
  | "ringer"
  | "dnd"
  | "brightness"
  | "wifi_panel"
  | "bluetooth"
  | "accessibility_settings";

export interface AndroidControlSpec {
  kind: AndroidActionKind;
  target?: string;
  value?: string;
  direction?: "up" | "down" | "left" | "right";
  numericValue?: number;
  x?: number;
  y?: number;
}

export interface AndroidScreenSnapshot {
  width: number;
  height: number;
  activeApp?: string;
  screenText?: string;
  uiElements?: PcUiElement[];
  imageBase64?: string;
  accessibilityEnabled?: boolean;
}

export type DeviceActionType =
  | "open_url"
  | "open_app"
  | "play_music"
  | "search_web"
  | "media_control"
  | "call_contact"
  | "riding_mode"
  | "pc_control"
  | "android_control";

export type WebSessionStep = "site_action" | "song_name" | "call_target";

export interface ActiveWebSession {
  site: string;
  url?: string;
  awaitingStep?: WebSessionStep | null;
  updatedAtIso: string;
}

export interface MediaHistoryItem {
  id: string;
  kind: "music" | "video" | "website";
  title: string;
  query?: string;
  url?: string;
  appHint?: string;
  playedAtIso: string;
  playCount: number;
}

export interface MusicTasteSeed {
  id: string;
  label: string;
  query: string;
  videoId?: string;
  weight: number;
  playCount: number;
  skipCount: number;
  lastPlayedAtIso?: string;
  source: "preset" | "learned" | "custom";
}

export interface MusicTasteMutation {
  mode: "add" | "focus" | "remove" | "skip" | "reset";
  query?: string;
  videoId?: string;
}

export interface NativeSimOption {
  slotIndex: number;
  label: string;
  carrierName?: string;
}

export interface NativeAppOption {
  label: string;
  packageName: string;
  userSerial: number;
  isClonedProfile?: boolean;
}

export interface NativeContactOption {
  displayName: string;
  phoneNumber: string;
}

export interface PendingNativeChoice {
  kind: "sim" | "app" | "contact_confirm";
  promptText: string;
  contactName?: string;
  phoneNumber?: string;
  queriedName?: string;
  simHint?: string;
  appName?: string;
  fallbackUrl?: string;
  simOptions?: NativeSimOption[];
  appOptions?: NativeAppOption[];
  contactOptions?: NativeContactOption[];
}

export interface DeviceActionSpec {
  actionType: DeviceActionType;
  targetName: string;
  appHint?: string;
  url?: string;
  query?: string;
  siteKey?: string;
  followUpStep?: WebSessionStep | null;
  mediaCommand?: "next" | "previous" | "pause" | "play" | null;
  contactQuery?: string;
  simHint?: string;
  simSlot?: number;
  selectedPackage?: string;
  userSerial?: number;
  ridingModeAction?: "activate" | "deactivate" | null;
  pcControl?: PcControlSpec;
  pcSteps?: PcControlSpec[];
  androidControl?: AndroidControlSpec;
  androidSteps?: AndroidControlSpec[];
  silentExecution?: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  sources?: GroundingSource[];
  calendarAction?: CalendarDraft | null;
  reminderAction?: ReminderItem | null;
  documentAction?: DocumentDraftSpec | null;
  uiDesignAction?: UiDesignSpec | null;
  deviceAction?: DeviceActionSpec | null;
  nativeChoice?: PendingNativeChoice | null;
  attachments?: Array<{
    id: string;
    name: string;
    mimeType: string;
    kind: AttachmentKind;
    previewUrl?: string;
  }>;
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
  durationSec?: number;
  isShort?: boolean;
  tags?: string[];
  descriptionSnippet?: string;
  engagementRatePct?: number;
}

export interface YouTubeGrowthAudit {
  analyzedVideos: number;
  avgViewsRecent: number;
  avgEngagementPct: number;
  shortsCount: number;
  longFormCount: number;
  shortsAvgViews: number;
  longAvgViews: number;
  topVideoTitle: string;
  topVideoViews: number;
  weakVideoTitle: string;
  weakVideoViews: number;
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
  format?: "Short" | "Long";
}

export interface CreatorCaptionSuggestion {
  label: string;
  text: string;
}

export interface YouTubeStrategyAdvice {
  performanceDiagnosis: string;
  viewsImprovementFixes: string[];
  ideas: YouTubeVideoIdea[];
  captions: CreatorCaptionSuggestion[];
  trendingHashtags: string[];
  nicheHashtags: string[];
  spokenSummary: string;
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
  hasSearchConsoleRead: boolean;
}

export interface SearchConsoleSite {
  siteUrl: string;
  permissionLevel: string;
}

export interface SearchConsoleRow {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface SearchConsoleDailyPoint {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface SearchConsolePeriodTotals {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  startDate: string;
  endDate: string;
}

export interface SearchConsoleRisingQuery {
  query: string;
  recentClicks: number;
  prevClicks: number;
  gain: number;
  impressions: number;
  position: number;
}

export interface SearchConsoleDashboard {
  sites: SearchConsoleSite[];
  selectedSiteUrl: string;
  days: number;
  current: SearchConsolePeriodTotals;
  previous: SearchConsolePeriodTotals;
  clicksDelta: number;
  clicksDeltaPct: number | null;
  impressionsDelta: number;
  daily: SearchConsoleDailyPoint[];
  topQueries: SearchConsoleRow[];
  topPages: SearchConsoleRow[];
  quickWinQueries: SearchConsoleRow[];
  risingQueries: SearchConsoleRisingQuery[];
}

export interface SearchConsoleSeoAction {
  priority: "HIGH" | "MEDIUM";
  target: string;
  issue: string;
  recommendation: string;
}

export interface SearchConsoleSeoAdvice {
  headline: string;
  trafficSummary: string;
  spokenSummary: string;
  actions: SearchConsoleSeoAction[];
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

export interface InstagramAuthStatus {
  connected: boolean;
  userId?: string;
  username?: string;
  name?: string;
  accountType?: string;
}

export interface InstagramProfileStats {
  userId: string;
  username: string;
  name?: string;
  accountType?: string;
  biography?: string;
  profilePictureUrl?: string;
  followersCount: number;
  followsCount: number;
  mediaCount: number;
}

export interface InstagramMediaItem {
  id: string;
  caption: string;
  mediaType: "IMAGE" | "VIDEO" | "CAROUSEL_ALBUM" | string;
  mediaProductType?: string;
  permalink?: string;
  thumbnailUrl?: string;
  timestamp: string;
  likeCount: number;
  commentsCount: number;
  views?: number;
  reach?: number;
  saved?: number;
  shares?: number;
  engagementRatePct: number;
}

export interface InstagramGrowthAudit {
  analyzedPosts: number;
  avgViews: number;
  avgReach: number;
  avgLikes: number;
  avgComments: number;
  avgEngagementPct: number;
  reelsCount: number;
  carouselCount: number;
  imageCount: number;
  reelsAvgViews: number;
  nonReelsAvgViews: number;
  topPostLabel: string;
  topPostViews: number;
  weakPostLabel: string;
  weakPostViews: number;
  avgHashtagsPerPost: number;
  bestPostingHoursIst: string;
}

export interface InstagramDashboard {
  profile: InstagramProfileStats;
  media: InstagramMediaItem[];
  audit: InstagramGrowthAudit;
  insightsWarning?: string;
}

export interface InstagramContentIdea {
  title: string;
  format: "Reel" | "Carousel" | "Story";
  hook: string;
  angle: string;
}

export interface CreatorReelScript {
  title: string;
  targetAudience: string;
  hook0to3s: string;
  bodyOutline: string;
  ctaToClient: string;
  captionHint: string;
}

export interface InstagramStrategyAdvice {
  performanceDiagnosis: string;
  viewsImprovementFixes: string[];
  reelScripts?: CreatorReelScript[];
  contentIdeas: InstagramContentIdea[];
  captions: CreatorCaptionSuggestion[];
  trendingHashtags: string[];
  nicheHashtags: string[];
  spokenSummary: string;
}
