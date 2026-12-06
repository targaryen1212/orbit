export type OrbitId = string;
export type OrbitTimestamp = string;

export type OrbitSourceType =
  | "url"
  | "text"
  | "image"
  | "audio"
  | "video"
  | "file"
  | "note"
  | "quote"
  | "event";

export type OrbitPrivacyScope = "private" | "shared" | "public";
export type OrbitItemStatus = "pending" | "processing" | "completed" | "degraded" | "failed";

/**
 * Why an item is `degraded` or `failed`. Open set: services may add reasons,
 * so compare against the known values and treat anything else as unknown.
 * `ai_allowance_exhausted` means the account's AI allowance ran out before
 * the item was analysed; the save itself is kept and can be reprocessed.
 */
export type OrbitItemStatusReason =
  | "ai_allowance_exhausted"
  | "provider_monthly_limit"
  | "ai_consent_declined"
  | (string & {});

/** A poster image for an item that has a picture but no analysed content. */
export interface OrbitItemPoster {
  url: string;
  width?: number;
  height?: number;
}

/** Longest `summary` a service returns (the Orbb search document keeps up to 1,200 characters). */
export const ORBIT_SUMMARY_MAX_CHARS = 1200;

export interface OrbitSource {
  type: OrbitSourceType;
  url?: string;
  text?: string;
  mimeType?: string;
  platform?: string;
  capturedAt?: OrbitTimestamp;
  raw?: Record<string, unknown>;
}

export interface OrbitEntitySet {
  people?: string[];
  organizations?: string[];
  places?: string[];
  topics?: string[];
  [key: string]: string[] | undefined;
}

export interface OrbitGeoPoint {
  latitude: number;
  longitude: number;
  precision?: "exact" | "approximate" | "city" | "region" | "unknown";
  source?: string;
}

export interface OrbitAddress {
  label?: string;
  street?: string;
  locality?: string;
  region?: string;
  postalCode?: string;
  country?: string;
  countryCode?: string;
}

export interface OrbitResource {
  id?: OrbitId;
  name: string;
  type: string;
  searchQuery?: string;
  url?: string;
  geo?: OrbitGeoPoint;
  address?: OrbitAddress;
  metadata?: Record<string, unknown>;
}

export interface OrbitItemContent {
  text?: string;
  caption?: string;
  transcript?: string;
}

export interface OrbitItem {
  schemaVersion: "orbit.item.v0";
  id: OrbitId;
  ownerId: OrbitId;
  title?: string | null;
  summary?: string | null;
  note?: string | null;
  source: OrbitSource;
  content?: OrbitItemContent;
  tags?: string[];
  entities?: OrbitEntitySet;
  resources?: OrbitResource[];
  privacy?: {
    scope: OrbitPrivacyScope;
    redaction?: string[];
  };
  status?: OrbitItemStatus;
  /** Present when `status` is `degraded` or `failed` and the service knows why. */
  statusReason?: OrbitItemStatusReason | null;
  /** Poster shown when the item has a picture but no analysed content. */
  poster?: OrbitItemPoster | null;
  metadata?: Record<string, unknown>;
  createdAt: OrbitTimestamp;
  updatedAt?: OrbitTimestamp;
}

export type OrbitEvidenceKind =
  | "summary"
  | "note"
  | "caption"
  | "transcript"
  | "body"
  | "resource"
  | "entity"
  | "location"
  | "event"
  | "custom";

export interface OrbitEvidenceChunk {
  schemaVersion: "orbit.evidence.v0";
  id: OrbitId;
  ownerId: OrbitId;
  itemId: OrbitId;
  kind: OrbitEvidenceKind;
  text: string;
  sourceFields: string[];
  category?: string;
  tags?: string[];
  entities?: OrbitEntitySet;
  resources?: OrbitResource[];
  createdAt?: OrbitTimestamp;
  itemCreatedAt?: OrbitTimestamp;
  metadata?: Record<string, unknown>;
}

export interface OrbitRelation {
  schemaVersion: "orbit.relation.v0";
  id: OrbitId;
  ownerId: OrbitId;
  fromItemId: OrbitId;
  toItemId: OrbitId;
  relationType: "semantic" | "entity" | "temporal" | "coactivation" | "manual" | "mixed";
  strength: number;
  signals: {
    semantic?: number;
    entityOverlap?: number;
    temporal?: number;
    coActivation?: number;
    [key: string]: number | undefined;
  };
  createdAt?: OrbitTimestamp;
  updatedAt?: OrbitTimestamp;
  metadata?: Record<string, unknown>;
}

/**
 * Where a fact about the person comes from. Only `stated` and `confirmed`
 * facts are the person's own assertions; the others are Orbb's guesses and
 * must never be presented or written as if the person said them.
 *
 * - `stated`: the person said it (in chat or in a note).
 * - `confirmed`: Orbb asked and the person agreed.
 * - `derived_from_saves`: counted from what they saved. A behavioural signal,
 *   not a statement of taste.
 * - `inferred_from_chat`: older, unverified inference from conversation.
 */
export type OrbitFactBasis = "stated" | "confirmed" | "derived_from_saves" | "inferred_from_chat";

/** Bases the person asserted. Only facts with these bases may be corrected through the SDK. */
export const ORBIT_ASSERTED_FACT_BASES: readonly OrbitFactBasis[] = ["stated", "confirmed"];

export type OrbitFactKind =
  | "fact"
  | "preference"
  | "intent"
  | "recommendation"
  | "thought"
  | "event"
  | "relationship"
  | "reference";

/** Longest fact text the SDK sends. A service may enforce a shorter limit. */
export const ORBIT_FACT_MAX_CHARS = 1000;

export interface OrbitUserFact {
  schemaVersion: "orbit.user_fact.v0";
  id: OrbitId;
  ownerId: OrbitId;
  content: string;
  /** Legacy provenance. Prefer `basis`. */
  source: "explicit" | "conversation" | "import" | "inference";
  /** Provenance in the Orbb memory model. Absent on stores that predate it. */
  basis?: OrbitFactBasis;
  kind?: OrbitFactKind;
  confidence?: number;
  /** `superseded` facts are kept as history and are not current. */
  status?: "active" | "archived" | "deleted" | "superseded";
  /** Opaque revision for optimistic concurrency; sent back as `expectedVersion` when correcting. */
  version?: string;
  /** The earlier fact this one replaces, when it was a correction. */
  supersedes?: OrbitId | null;
  /** The later fact that replaced this one. */
  supersededBy?: OrbitId | null;
  /** When the fact stops being current (for example a plan for next week). */
  expiresAt?: OrbitTimestamp | null;
  createdAt: OrbitTimestamp;
  updatedAt?: OrbitTimestamp;
  metadata?: Record<string, unknown>;
}

/**
 * A fact the person is stating. There is deliberately no `basis`, `source`,
 * `confidence` or `status` here: the service stamps `basis: "stated"`, and
 * the client refuses requests that try to set provenance.
 */
export interface CreateOrbitUserFactRequest {
  content: string;
  kind?: OrbitFactKind;
  expiresAt?: OrbitTimestamp;
  /** A stated fact this one replaces (a change of mind). */
  supersedes?: OrbitId;
  metadata?: Record<string, unknown>;
}

/** What the service says about AI use of the person's content (`GET /consent/ai`). */
export interface OrbitAiConsent {
  /** `true` allowed, `false` declined, `null` not answered yet. */
  granted: boolean | null;
  /** The service may send content to AI services right now. */
  allowed: boolean;
  /** The person has not answered and has to before AI runs. */
  required: boolean;
  answeredAt?: OrbitTimestamp | null;
  answeredVersion?: string | null;
  currentVersion?: string;
  disclosure?: Record<string, unknown>;
}

export interface CreateOrbitItemInput {
  ownerId: OrbitId;
  source: OrbitSource;
  title?: string | null;
  summary?: string | null;
  note?: string | null;
  content?: OrbitItemContent;
  tags?: string[];
  entities?: OrbitEntitySet;
  resources?: OrbitResource[];
  privacy?: OrbitItem["privacy"];
  status?: OrbitItemStatus;
  metadata?: Record<string, unknown>;
  id?: OrbitId;
  createdAt?: OrbitTimestamp;
}

export type CreateOrbitItemRequest = Omit<CreateOrbitItemInput, "ownerId" | "id" | "createdAt">;

export interface UpdateOrbitItemRequest {
  title?: string | null;
  summary?: string | null;
  note?: string | null;
  tags?: string[];
  privacy?: OrbitItem["privacy"];
  metadata?: Record<string, unknown>;
}

export interface OrbitListItemsResponse {
  items: OrbitItem[];
  nextCursor?: string | null;
}

export interface OrbitListUserFactsResponse {
  facts: OrbitUserFact[];
  nextCursor?: string | null;
}

/**
 * Response envelope from the bookmark ingestion route. The route is served by
 * the private Orbb backend; only the fields listed here are contractual.
 */
export interface OrbitBookmarkSaveResult {
  data?: {
    id?: string;
    bookmarkId?: string;
    status?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface OrbitSearchFilters {
  itemIds?: OrbitId[];
  category?: string;
  tags?: string[];
  sourceTypes?: OrbitSourceType[];
  entities?: Partial<OrbitEntitySet>;
  createdAfter?: OrbitTimestamp;
  createdBefore?: OrbitTimestamp;
}

export interface OrbitEvidenceSearchInput {
  ownerId: OrbitId;
  query: string;
  filters?: OrbitSearchFilters;
  limit?: number;
}

export interface OrbitSearchHit<T> {
  item: T;
  score: number;
  keywordScore?: number;
}

export type OrbitQrAuthStatus =
  | "pending"
  | "authorized"
  | "expired"
  | "cancelled"
  | "consumed";

export interface OrbitQrAuthClientInfo {
  type?: string;
  name?: string;
  extensionId?: string;
  platform?: string;
}

export interface CreateOrbitQrAuthSessionInput {
  client?: OrbitQrAuthClientInfo;
  scopes?: string[];
}

export interface OrbitQrAuthSession {
  schemaVersion: "orbit.auth.qr_session.v0";
  sessionId: string;
  code: string;
  status: OrbitQrAuthStatus;
  verificationUri: string;
  verificationUriComplete: string;
  qrImageUrl?: string;
  expiresAt: OrbitTimestamp;
  pollAfterMs?: number;
}

export interface OrbitQrAuthUser {
  uid: string;
  email?: string;
  displayName?: string;
  photoURL?: string;
}

export interface OrbitQrAuthToken {
  tokenType: "firebase_custom_token" | "bearer";
  customToken?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  expiresAt?: OrbitTimestamp;
}

export interface OrbitQrAuthResult {
  schemaVersion: "orbit.auth.qr_result.v0";
  sessionId: string;
  status: OrbitQrAuthStatus;
  user?: OrbitQrAuthUser | null;
  token?: OrbitQrAuthToken;
}

export interface OrbitExtensionAuthRevokeResult {
  status: "revoked";
}

export interface OrbitQrAuthPollInput {
  sessionId: string;
  code: string;
}

export interface OrbitQrAuthWaitOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  pollIntervalMs?: number;
}

export interface OrbitStore {
  putItem(input: CreateOrbitItemInput | OrbitItem): Promise<OrbitItem>;
  getItem(itemId: OrbitId, ownerId: OrbitId): Promise<OrbitItem | null>;
  listItems(ownerId: OrbitId, options?: { limit?: number }): Promise<OrbitItem[]>;
  updateItem(itemId: OrbitId, ownerId: OrbitId, patch: UpdateOrbitItemRequest): Promise<OrbitItem | null>;
  deleteItem(itemId: OrbitId, ownerId: OrbitId): Promise<boolean>;
  indexItem(itemId: OrbitId, ownerId: OrbitId): Promise<OrbitEvidenceChunk[]>;
  putEvidenceChunks(chunks: OrbitEvidenceChunk[]): Promise<OrbitEvidenceChunk[]>;
  searchEvidence(input: OrbitEvidenceSearchInput): Promise<Array<OrbitSearchHit<OrbitEvidenceChunk>>>;
  upsertUserFact(input: Omit<OrbitUserFact, "schemaVersion" | "id" | "createdAt"> & { id?: OrbitId; createdAt?: OrbitTimestamp }): Promise<OrbitUserFact>;
  getUserFact?(factId: OrbitId, ownerId: OrbitId): Promise<OrbitUserFact | null>;
  listUserFacts(ownerId: OrbitId, options?: { limit?: number }): Promise<OrbitUserFact[]>;
  deleteUserFact(factId: OrbitId, ownerId: OrbitId): Promise<boolean>;
}
