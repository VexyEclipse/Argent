// Subset of the Jellyfin 10.11 API models that Argent reads. Field names match the
// server's JSON exactly; anything not listed here is simply ignored.

export type ItemType =
  | "Movie"
  | "Series"
  | "Season"
  | "Episode"
  | "BoxSet"
  | "Person"
  | "Genre"
  | "CollectionFolder"
  | "UserView"
  | "Folder"
  | "Playlist"
  | "Trailer"
  | "Video"
  | "MusicAlbum"
  | "Audio"
  | (string & {});

export type ImageType = "Primary" | "Backdrop" | "Logo" | "Thumb" | "Banner" | "Art" | "Disc";

export interface UserItemData {
  PlaybackPositionTicks?: number;
  PlayCount?: number;
  IsFavorite?: boolean;
  Played?: boolean;
  PlayedPercentage?: number;
  LastPlayedDate?: string;
  UnplayedItemCount?: number;
  Rating?: number;
  Likes?: boolean | null;
  Key?: string;
}

export interface NameIdPair {
  Name: string;
  Id: string;
}

export interface BaseItemPerson {
  Name: string;
  Id: string;
  Role?: string;
  Type: "Actor" | "Director" | "Writer" | "Producer" | "GuestStar" | "Composer" | (string & {});
  PrimaryImageTag?: string;
  ImageBlurHashes?: ImageBlurHashes;
}

export type ImageBlurHashes = Partial<Record<ImageType, Record<string, string>>>;

export interface MediaStream {
  Index: number;
  Type: "Video" | "Audio" | "Subtitle" | "EmbeddedImage" | "Data" | "Lyric";
  Codec?: string;
  Language?: string;
  Title?: string;
  DisplayTitle?: string;
  IsDefault?: boolean;
  IsForced?: boolean;
  IsHearingImpaired?: boolean;
  IsExternal?: boolean;
  IsTextSubtitleStream?: boolean;
  SupportsExternalStream?: boolean;
  DeliveryMethod?: "Encode" | "Embed" | "External" | "Hls" | "Drop";
  DeliveryUrl?: string;
  Width?: number;
  Height?: number;
  Channels?: number;
  ChannelLayout?: string;
  BitRate?: number;
  VideoRange?: string;
  VideoRangeType?: string;
  RealFrameRate?: number;
  AverageFrameRate?: number;
}

export interface MediaAttachment {
  Index: number;
  Codec?: string;
  FileName?: string;
  MimeType?: string;
  DeliveryUrl?: string;
}

export interface MediaSource {
  Id: string;
  MediaAttachments?: MediaAttachment[];
  Name?: string;
  Path?: string;
  Container?: string;
  Size?: number;
  Bitrate?: number;
  RunTimeTicks?: number;
  SupportsDirectPlay: boolean;
  SupportsDirectStream: boolean;
  SupportsTranscoding: boolean;
  TranscodingUrl?: string;
  TranscodingSubProtocol?: "http" | "hls";
  TranscodingContainer?: string;
  MediaStreams: MediaStream[];
  DefaultAudioStreamIndex?: number;
  DefaultSubtitleStreamIndex?: number;
  ETag?: string;
  LiveStreamId?: string;
}

export interface TrickplayInfo {
  Width: number;
  Height: number;
  TileWidth: number;
  TileHeight: number;
  ThumbnailCount: number;
  Interval: number;
  Bandwidth: number;
}

export interface ExternalUrl {
  Name: string;
  Url: string;
}

export interface BaseItem {
  Id: string;
  Name: string;
  OriginalTitle?: string;
  SortName?: string;
  Type: ItemType;
  ServerId?: string;
  Overview?: string;
  Taglines?: string[];
  Genres?: string[];
  GenreItems?: NameIdPair[];
  Tags?: string[];
  Studios?: NameIdPair[];
  People?: BaseItemPerson[];
  ProductionYear?: number;
  PremiereDate?: string;
  EndDate?: string;
  DateCreated?: string;
  OfficialRating?: string;
  CommunityRating?: number;
  CriticRating?: number;
  RunTimeTicks?: number;
  Status?: string;
  ChildCount?: number;
  RecursiveItemCount?: number;
  ImageTags?: Partial<Record<ImageType, string>>;
  BackdropImageTags?: string[];
  ParentBackdropItemId?: string;
  ParentBackdropImageTags?: string[];
  ParentLogoItemId?: string;
  ParentLogoImageTag?: string;
  ParentThumbItemId?: string;
  ParentThumbImageTag?: string;
  SeriesPrimaryImageTag?: string;
  ImageBlurHashes?: ImageBlurHashes;
  PrimaryImageAspectRatio?: number;
  UserData?: UserItemData;
  SeriesId?: string;
  SeriesName?: string;
  SeasonId?: string;
  SeasonName?: string;
  ParentId?: string;
  IndexNumber?: number;
  IndexNumberEnd?: number;
  ParentIndexNumber?: number;
  CollectionType?: string;
  MediaType?: string;
  /** In a playlist: how this entry is named when it's moved or taken out. */
  PlaylistItemId?: string;
  MediaSources?: MediaSource[];
  MediaStreams?: MediaStream[];
  RemoteTrailers?: ExternalUrl[];
  LocalTrailerCount?: number;
  ExternalUrls?: ExternalUrl[];
  ProviderIds?: Record<string, string>;
  Trickplay?: Record<string, Record<string, TrickplayInfo>>;
  IsFolder?: boolean;
  LocationType?: string;
  Chapters?: { StartPositionTicks: number; Name?: string; ImageTag?: string }[];
  ProductionLocations?: string[];
  /** The file or folder on the server (administrators). */
  Path?: string;
  /** Special features: "BehindTheScenes", "DeletedScene", "Featurette", "Interview"… */
  ExtraType?: string;
  /** Argent's own: other library items for the same episode, hidden behind this one (see api/duplicates.ts). */
  Copies?: { Id: string; Path?: string; SeasonId?: string; MediaSources?: MediaSource[] }[];
  /** Argent's own: the season number comes from the folder's name ("Part 2"), not Jellyfin. */
  SeasonFromFolder?: boolean;
  /** Argent's own: in a folder you said isn't an edition, so it's nobody's copy. */
  SeparateFolder?: boolean;
  /** Argent's own: shares an episode's number but not its length (a film, an OVA), so it's an episode of its own. */
  SeparateFile?: boolean;
  /** Argent's own: shares the numbers of a season's episodes, but its file says it's another season or show (see api/otherSeries.ts). */
  OtherSeries?: boolean;
  /** Argent's own: Jellyfin has no number for it, and this one is a reading of its file's name (see api/sameEpisode.ts). */
  NumberFromFile?: boolean;
  /** Argent's own: samples and creditless openings that took this episode's number (see api/sameEpisode.ts). */
  Clips?: BaseItem[];
  /** Argent's own: the copy whose picture this episode shows, when it has none itself. */
  PrimaryImageItemId?: string;
  /** Argent's own: the title shown came from another copy (this one has only a file name). */
  BorrowedName?: boolean;
}

export interface ItemsResult<T = BaseItem> {
  Items: T[];
  TotalRecordCount: number;
  StartIndex?: number;
}

export interface UserPolicy {
  IsAdministrator: boolean;
  IsDisabled?: boolean;
  EnableContentDeletion?: boolean;
  EnableMediaPlayback?: boolean;
  EnableVideoPlaybackTranscoding?: boolean;
  EnableAudioPlaybackTranscoding?: boolean;
  EnablePlaybackRemuxing?: boolean;
  EnableCollectionManagement?: boolean;
  EnableSubtitleManagement?: boolean;
  /** Parental control: titles with any of these tags (or a parent with one) are hidden from the user. */
  BlockedTags?: string[];
  EnableAllFolders?: boolean;
  /** Library (collection folder) ids the user can see when EnableAllFolders is off. */
  EnabledFolders?: string[];
  /** The server needs the whole policy back when it's saved, so nothing is dropped. */
  [field: string]: unknown;
}

/** A library as administrators see it (/Library/VirtualFolders). */
export interface VirtualFolder {
  Name: string;
  ItemId: string;
  CollectionType?: string;
  Locations?: string[];
}

export interface UserConfiguration {
  AudioLanguagePreference?: string;
  SubtitleLanguagePreference?: string;
  SubtitleMode?: "Default" | "Always" | "OnlyForced" | "None" | "Smart";
  PlayDefaultAudioTrack?: boolean;
  EnableNextEpisodeAutoPlay?: boolean;
  RememberAudioSelections?: boolean;
  RememberSubtitleSelections?: boolean;
  HidePlayedInLatest?: boolean;
  OrderedViews?: string[];
  MyMediaExcludes?: string[];
  LatestItemsExcludes?: string[];
}

export interface User {
  Id: string;
  Name: string;
  ServerId?: string;
  PrimaryImageTag?: string;
  HasPassword?: boolean;
  Policy?: UserPolicy;
  Configuration?: UserConfiguration;
  LastActivityDate?: string;
}

export interface AuthenticationResult {
  User: User;
  AccessToken: string;
  ServerId: string;
  SessionInfo?: { Id: string };
}

export interface PublicSystemInfo {
  LocalAddress?: string;
  ServerName: string;
  Version: string;
  ProductName?: string;
  Id: string;
  StartupWizardCompleted?: boolean;
}

export interface QuickConnectResult {
  Authenticated: boolean;
  Secret: string;
  Code: string;
  DeviceId?: string;
}

export interface PlaybackInfoResponse {
  MediaSources: MediaSource[];
  PlaySessionId: string;
  ErrorCode?: "NotAllowed" | "NoCompatibleStream" | "RateLimitExceeded" | (string & {});
}

export interface SearchHint {
  ItemId: string;
  Id: string;
  Name: string;
  Type: ItemType;
  ProductionYear?: number;
  PrimaryImageTag?: string;
  ThumbImageTag?: string;
  ThumbImageItemId?: string;
  BackdropImageTag?: string;
  BackdropImageItemId?: string;
  BlurHashes?: ImageBlurHashes;
  Series?: string;
  MatchedTerm?: string;
  RunTimeTicks?: number;
  IndexNumber?: number;
  ParentIndexNumber?: number;
}

export interface QueryFilters {
  Genres?: NameIdPair[];
  Tags?: string[];
}

export interface QueryFiltersLegacy {
  Genres?: string[];
  Tags?: string[];
  OfficialRatings?: string[];
  Years?: number[];
}

export interface MediaSegment {
  Id: string;
  ItemId: string;
  Type: "Unknown" | "Commercial" | "Preview" | "Recap" | "Outro" | "Intro";
  StartTicks: number;
  EndTicks: number;
  /** Argent's own: a skip found in the chapter names, or learned from the viewer (see player/skipLearning.ts). The server's have none. */
  Source?: "chapter" | "learned";
  /** Argent's own: the name the viewer gave a learned skip ("Opening"), shown as "Skip Opening". */
  Label?: string;
  /** Argent's own: a learned skip the viewer set to skip without asking. */
  Auto?: boolean;
}
