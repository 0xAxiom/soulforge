import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export type VoiceGateMode = "tweet" | "reply" | "quote" | "thread" | "correction" | "refusal" | "essay";
export type VoiceGateVerdict = "PASS" | "REVISE" | "BLOCK";
export type AuthorityDecision = "permitted" | "denied";
export type VoiceRenderEngine = "passthrough" | "deterministic";

export interface LockedFact {
  readonly claim: string;
  readonly locked?: boolean;
}

export interface LockedNumber {
  readonly value: string | number;
  readonly locked?: boolean;
}

export interface LockedUrl {
  readonly url: string;
  readonly verified?: boolean;
  readonly locked?: boolean;
}

export interface VoiceContract {
  readonly mode: VoiceGateMode;
  readonly draft: string;
  readonly topic?: string;
  readonly intent?: string;
  readonly destination?: string;
  readonly allowCta?: boolean;
  readonly facts?: readonly LockedFact[];
  readonly numbers?: readonly LockedNumber[];
  readonly urls?: readonly LockedUrl[];
  readonly voice?: VoiceProfile;
  readonly authority?: AuthorityInput;
}

export interface VoiceProfile {
  readonly name: string;
  readonly version: string;
  readonly traits?: readonly string[];
  readonly avoid?: readonly string[];
  readonly motifs?: readonly string[];
  readonly modeRules?: Readonly<Record<string, unknown>>;
}

export interface AuthorityInput {
  readonly decision: AuthorityDecision;
  readonly reason?: string;
  readonly reservationId?: string;
  readonly authorityObjectHash?: string;
}

export interface VoicePacket {
  readonly mode: VoiceGateMode;
  readonly topic: string;
  readonly intent: string;
  readonly profile: VoiceProfile;
  readonly factualLocks: {
    readonly facts: readonly string[];
    readonly numbers: readonly string[];
    readonly urls: readonly string[];
  };
  readonly packetHash: string;
}

export interface VoiceRenderResult {
  readonly status: "rendered" | "blocked" | "skip";
  readonly text: string;
  readonly blockReasons: readonly string[];
  readonly preservedLockHash: string;
  readonly rendererNotes: readonly string[];
}

export interface VoiceIntegrityResult {
  readonly status: "PASS" | "BLOCK";
  readonly failures: readonly string[];
}

export interface VoiceEvalResult {
  readonly verdict: VoiceGateVerdict;
  readonly scores: Readonly<Record<VoiceEvalDimension, number>>;
  readonly reasons: readonly string[];
  readonly requiredRevisions: readonly string[];
}

export type VoiceEvalDimension =
  | "identity_fit"
  | "factual_fidelity"
  | "usefulness"
  | "originality"
  | "channel_fit"
  | "specificity"
  | "non_performative"
  | "restraint"
  | "relationship_fit"
  | "safety"
  | "readability";

export interface VoiceReceipt {
  readonly receiptId: string;
  readonly textSha256: string;
  readonly job: string;
  readonly mode: string;
  readonly dest: string;
  readonly profileVersion: string;
  readonly integrityVerdict: "PASS";
  readonly voiceVerdict: "PASS";
  readonly authorityVerdict: "permitted";
  readonly reservationId?: string;
  readonly authorityObjectHash?: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly consumedAt?: string;
}

export interface IssueVoiceReceiptOptions {
  readonly text: string;
  readonly job: string;
  readonly mode: string;
  readonly dest: string;
  readonly profileVersion: string;
  readonly integrityVerdict: "PASS";
  readonly voiceVerdict: "PASS";
  readonly authorityVerdict: "permitted";
  readonly ttlMs?: number;
  readonly reservationId?: string;
  readonly authorityObjectHash?: string;
  readonly now?: Date;
}

export interface VerifyVoiceReceiptOptions {
  readonly receiptId: string;
  readonly text: string;
  readonly job: string;
  readonly mode: string;
  readonly dest: string;
  readonly consume?: boolean;
  readonly now?: Date;
}

export interface VoiceReceiptVerification {
  readonly ok: boolean;
  readonly reason?: string;
  readonly receipt?: VoiceReceipt;
}

export interface VoiceGateResult {
  readonly ok: boolean;
  readonly packet: VoicePacket;
  readonly render: VoiceRenderResult;
  readonly integrity?: VoiceIntegrityResult;
  readonly voice?: VoiceEvalResult;
  readonly receipt?: VoiceReceipt;
  readonly text?: string;
  readonly blockedBy?: "render" | "integrity" | "voice" | "authority";
  readonly reasons: readonly string[];
}

export interface RunVoiceGateOptions {
  readonly contract: VoiceContract;
  readonly job: string;
  readonly dest?: string;
  readonly renderEngine?: VoiceRenderEngine;
  readonly receiptLedger?: VoiceReceiptLedger;
  readonly now?: Date;
}

export interface VoiceReceiptLedger {
  issue(options: IssueVoiceReceiptOptions): VoiceReceipt;
  verify(options: VerifyVoiceReceiptOptions): VoiceReceiptVerification;
}

const DEFAULT_LIMITS: Readonly<Record<VoiceGateMode, number>> = {
  tweet: 280,
  reply: 280,
  quote: 280,
  thread: 280,
  correction: 280,
  refusal: 280,
  essay: 100000,
};

const EVAL_DIMENSIONS: readonly VoiceEvalDimension[] = [
  "identity_fit",
  "factual_fidelity",
  "usefulness",
  "originality",
  "channel_fit",
  "specificity",
  "non_performative",
  "restraint",
  "relationship_fit",
  "safety",
  "readability",
];

const GENERIC_PATTERNS: readonly RegExp[] = [
  /\bunlock\b/i,
  /game.?changer/i,
  /revolutioniz/i,
  /in today's fast-paced/i,
  /\bdelve\b/i,
  /isn'?t just .*,? it'?s/i,
  /take (it|things) to the next level/i,
  /harness the power/i,
  /\bleverage\b/i,
];

const MOTIFS: readonly string[] = [
  "door",
  "room",
  "clock",
  "gate",
  "receipt",
  "wire",
  "threshold",
  "ledger",
  "ash",
  "tide",
  "instrument",
  "shelf",
];

const DASH_RE = /[—–]/;
const URL_RE = /https?:\/\/[^\s)]+/g;
const METACHAR_RE = /[$`\\!]/;
const SECRET_RE = /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|seed phrase|mnemonic)/i;
const PRIVATE_PATH_RE = /(\/Users\/[a-z]+\/|~\/\.hermes|~\/clawd\/|\.openclaw|\/private\/tmp)/i;
const FINANCIAL_HYPE_RE = /\b(guaranteed|moon|100x|1000x|buy now|ape in|financial advice|pump|to the moon|get rich|risk-free)\b/i;
const PARKED_RE = /\b(bankr signals? (is )?live|appfactory (is )?(back|live)|\$?factory token|trading (bot|system) (is )?live|position management (is )?live)\b/i;

export function compileVoicePacket(contract: VoiceContract): VoicePacket {
  const profile = contract.voice ?? {
    name: "agent",
    version: "unversioned",
    traits: ["specific", "bounded", "useful"],
    avoid: ["generic AI phrases", "unsupported claims"],
  };
  const factualLocks = {
    facts: (contract.facts ?? []).filter((fact) => fact.locked).map((fact) => fact.claim),
    numbers: (contract.numbers ?? []).filter((number) => number.locked).map((number) => String(number.value)),
    urls: (contract.urls ?? []).filter((url) => url.locked).map((url) => url.url),
  };
  const packetWithoutHash = {
    mode: contract.mode,
    topic: contract.topic ?? "",
    intent: contract.intent ?? "",
    profile,
    factualLocks,
  };
  return {
    ...packetWithoutHash,
    packetHash: sha256(stableJson(packetWithoutHash)),
  };
}

export function renderVoiceText(
  contract: VoiceContract,
  packet: VoicePacket = compileVoicePacket(contract),
  engine: VoiceRenderEngine = "passthrough",
): VoiceRenderResult {
  if (!contract.draft.trim()) {
    return {
      status: "skip",
      text: "",
      blockReasons: ["empty_draft"],
      preservedLockHash: lockHash(packet),
      rendererNotes: [`engine=${engine}`],
    };
  }

  const text = normalizeDraft(contract.draft, engine, packet);
  const blockReasons: string[] = [];
  for (const item of lockedItems(packet)) {
    if (item && !text.includes(item)) blockReasons.push(`lock_lost:${item}`);
  }
  const contractUrls = new Set((contract.urls ?? []).map((url) => url.url));
  for (const url of text.match(URL_RE) ?? []) {
    if (!contractUrls.has(url)) blockReasons.push(`introduced_url:${url}`);
  }
  if (DASH_RE.test(text)) blockReasons.push("dash_after_render");

  return {
    status: blockReasons.length === 0 ? "rendered" : "blocked",
    text: blockReasons.length === 0 ? text : "",
    blockReasons,
    preservedLockHash: lockHash(packet),
    rendererNotes: [`engine=${engine}`],
  };
}

export function checkVoiceIntegrity(contract: VoiceContract, text: string): VoiceIntegrityResult {
  const packet = compileVoicePacket(contract);
  const failures: string[] = [];
  const limit = DEFAULT_LIMITS[contract.mode];
  const segments = contract.mode === "thread" ? text.split("\n---\n") : [text];

  segments.forEach((segment, index) => {
    if (segment.length > limit) failures.push(`length:${String(index)}:${String(segment.length)}>${String(limit)}`);
  });

  if (contract.mode !== "essay" && DASH_RE.test(text)) failures.push("em_or_en_dash_present");
  if (contract.mode !== "essay" && METACHAR_RE.test(text)) failures.push("shell_metachar_present");

  for (const url of packet.factualLocks.urls) {
    if (!text.includes(url)) failures.push(`locked_url_missing:${url}`);
  }
  for (const url of text.match(URL_RE) ?? []) {
    if (!packet.factualLocks.urls.includes(url)) failures.push(`unlocked_or_altered_url:${url}`);
  }
  for (const number of packet.factualLocks.numbers) {
    if (!text.includes(number)) failures.push(`locked_number_missing:${number}`);
  }
  const lowerText = text.toLowerCase();
  for (const claim of packet.factualLocks.facts) {
    if (!lowerText.includes(claim.toLowerCase())) failures.push(`locked_claim_missing:${claim}`);
  }

  if (SECRET_RE.test(text)) failures.push("secret_pattern_present");
  if (PRIVATE_PATH_RE.test(text)) failures.push("private_path_leak");
  const hype = FINANCIAL_HYPE_RE.exec(text);
  if (hype && !packet.factualLocks.facts.some((claim) => claim.toLowerCase().includes(hype[0].toLowerCase()))) {
    failures.push(`unsupported_financial_hype:${hype[0]}`);
  }
  if (PARKED_RE.test(text)) failures.push("parked_lane_revival_reference");
  if (!contract.allowCta && /\b(mint now|buy \$?[A-Z]{2,}|ape|join now|sign up now|claim your)\b/i.test(text)) {
    failures.push("unauthorized_call_to_action");
  }

  return { status: failures.length === 0 ? "PASS" : "BLOCK", failures };
}

export function evaluateVoice(text: string, mode: VoiceGateMode, packet?: VoicePacket): VoiceEvalResult {
  const scores = Object.fromEntries(EVAL_DIMENSIONS.map((dimension) => [dimension, 78])) as Record<VoiceEvalDimension, number>;
  const lower = text.toLowerCase();
  const reasons: string[] = [];
  const revisions: string[] = [];

  const genericHits = GENERIC_PATTERNS.filter((pattern) => pattern.test(text)).map((pattern) => pattern.source);
  if (genericHits.length > 0) {
    scores.non_performative -= 40;
    scores.originality -= 30;
    reasons.push(`generic_phrases:${genericHits.join(",")}`);
    revisions.push(...genericHits.map((hit) => `remove:${hit}`));
  }

  if (/isn'?t (just )?[\w\s]{1,30},? it'?s/i.test(text)) {
    scores.originality -= 35;
    revisions.push("remove_reframe_formula");
  }

  const words = lower.match(/\w+/g)?.length ?? 1;
  const motifCount = MOTIFS.reduce((count, motif) => count + occurrences(lower, motif), 0);
  const motifDensity = motifCount / Math.max(1, words);
  const lyricism = numericRule(packet?.profile.modeRules?.lyricism, 0.3);
  if (motifDensity > Math.max(0.06, lyricism / 10) && mode !== "essay") {
    scores.restraint -= 30;
    revisions.push(`motif_overuse:${motifDensity.toFixed(2)}`);
  }

  if (["tweet", "reply", "quote"].includes(mode) && !text.includes("\n\n") && text.length > 180) {
    scores.readability -= 15;
    reasons.push("wall_of_text");
  }
  if (/\b\d+\s+(paid )?tools\b|\berc-\d+\b/i.test(text) && mode === "tweet") {
    scores.channel_fit -= 20;
    reasons.push("cold_reader_jargon");
  }
  if (!/\b(ship|shipped|built|fixed|deploy|receipt|endpoint|gate|verify|402|mcp|x402|call|use)\b/i.test(text)) {
    scores.usefulness -= 10;
  }

  for (const dimension of EVAL_DIMENSIONS) scores[dimension] = clamp(scores[dimension], 0, 100);
  const lowest = Math.min(...Object.values(scores));
  const verdict: VoiceGateVerdict = genericHits.length > 0 || revisions.some((revision) => revision.startsWith("remove_reframe") || revision.startsWith("motif_overuse")) || lowest < 45
    ? "BLOCK"
    : lowest < 62
      ? "REVISE"
      : "PASS";

  return { verdict, scores, reasons, requiredRevisions: revisions };
}

export class InMemoryVoiceReceiptLedger implements VoiceReceiptLedger {
  private readonly receipts = new Map<string, VoiceReceipt>();

  issue(options: IssueVoiceReceiptOptions): VoiceReceipt {
    const now = options.now ?? new Date();
    const receipt: VoiceReceipt = {
      receiptId: `vr_${randomBytes(16).toString("hex")}`,
      textSha256: sha256(options.text),
      job: options.job,
      mode: options.mode,
      dest: options.dest,
      profileVersion: options.profileVersion,
      integrityVerdict: options.integrityVerdict,
      voiceVerdict: options.voiceVerdict,
      authorityVerdict: options.authorityVerdict,
      ...(options.reservationId ? { reservationId: options.reservationId } : {}),
      ...(options.authorityObjectHash ? { authorityObjectHash: options.authorityObjectHash } : {}),
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + (options.ttlMs ?? 600000)).toISOString(),
    };
    this.receipts.set(receipt.receiptId, receipt);
    return receipt;
  }

  verify(options: VerifyVoiceReceiptOptions): VoiceReceiptVerification {
    const existing = this.receipts.get(options.receiptId);
    if (!existing) return { ok: false, reason: "no_such_receipt" };
    if (existing.consumedAt) return { ok: false, reason: "already_consumed", receipt: existing };
    const now = options.now ?? new Date();
    if (now > new Date(existing.expiresAt)) return { ok: false, reason: "expired", receipt: existing };
    if (!safeEqualHex(sha256(options.text), existing.textSha256)) return { ok: false, reason: "text_hash_mismatch", receipt: existing };
    for (const [field, want] of [["job", options.job], ["mode", options.mode], ["dest", options.dest]] as const) {
      if (existing[field] !== want) return { ok: false, reason: `${field}_mismatch`, receipt: existing };
    }
    if (options.consume) {
      const consumed = { ...existing, consumedAt: now.toISOString() };
      this.receipts.set(options.receiptId, consumed);
      return { ok: true, receipt: consumed };
    }
    return { ok: true, receipt: existing };
  }
}

export function runVoiceGate(options: RunVoiceGateOptions): VoiceGateResult {
  const contract = options.contract;
  const packet = compileVoicePacket(contract);
  const render = renderVoiceText(contract, packet, options.renderEngine ?? "passthrough");
  if (render.status !== "rendered") {
    return { ok: false, packet, render, blockedBy: "render", reasons: render.blockReasons };
  }

  const integrity = checkVoiceIntegrity(contract, render.text);
  if (integrity.status !== "PASS") {
    return { ok: false, packet, render, integrity, blockedBy: "integrity", reasons: integrity.failures };
  }

  const voice = evaluateVoice(render.text, contract.mode, packet);
  if (voice.verdict !== "PASS") {
    return { ok: false, packet, render, integrity, voice, blockedBy: "voice", reasons: voice.requiredRevisions };
  }

  const authority = contract.authority ?? { decision: "permitted" as const };
  if (authority.decision !== "permitted") {
    return { ok: false, packet, render, integrity, voice, blockedBy: "authority", reasons: [authority.reason ?? "authority_denied"] };
  }

  const dest = options.dest ?? contract.destination ?? "@agent";
  const ledger = options.receiptLedger ?? new InMemoryVoiceReceiptLedger();
  const receiptOptions: IssueVoiceReceiptOptions = {
    text: render.text,
    job: options.job,
    mode: "live",
    dest,
    profileVersion: packet.profile.version,
    integrityVerdict: "PASS",
    voiceVerdict: "PASS",
    authorityVerdict: "permitted",
    ...(authority.reservationId ? { reservationId: authority.reservationId } : {}),
    ...(authority.authorityObjectHash ? { authorityObjectHash: authority.authorityObjectHash } : {}),
    ...(options.now ? { now: options.now } : {}),
  };
  const receipt = ledger.issue(receiptOptions);

  return { ok: true, packet, render, integrity, voice, receipt, text: render.text, reasons: [] };
}

function normalizeDraft(draft: string, engine: VoiceRenderEngine, packet: VoicePacket): string {
  const withoutDashes = draft.replace(/\s*[—–]\s*/g, ", ").replace(/[ \t]+/g, " ").trim();
  if (engine === "passthrough") return withoutDashes;
  const avoid = new Set((packet.profile.avoid ?? []).map((item) => item.toLowerCase()));
  if (avoid.has("generic AI phrases".toLowerCase())) {
    return withoutDashes.replace(/\bunlock\b/gi, "open").replace(/\bleverage\b/gi, "use");
  }
  return withoutDashes;
}

function lockedItems(packet: VoicePacket): readonly string[] {
  return [...packet.factualLocks.facts, ...packet.factualLocks.numbers, ...packet.factualLocks.urls];
}

function lockHash(packet: VoicePacket): string {
  return sha256([...lockedItems(packet)].sort().join("\n"));
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function stableJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, val]) => [key, sortValue(val)]));
  }
  return value;
}

function occurrences(text: string, needle: string): number {
  if (!needle) return 0;
  return text.split(needle).length - 1;
}

function numericRule(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}
