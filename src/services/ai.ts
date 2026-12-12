import { Arc, GoalDraft, type AgeRange, type ActivityDifficulty, type ActivityRepeatRule, type ActivityType } from '../domain/types';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Calendar from 'expo-calendar/legacy';
import { Platform } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';
import { getFocusAreaLabel } from '../domain/focusAreas';
import { buildHybridArcGuidelinesBlock } from '../domain/arcHybridPrompt';
import { mockGenerateArcs } from './mockAi';
import { getEnvVar } from '../utils/getEnv';
import { useAppStore, type ActivityTagHistoryIndex, type LlmModel } from '../store/useAppStore';
import { useEntitlementsStore } from '../store/useEntitlementsStore';
import { openPaywallInterstitial, type PaywallSource } from './paywall';
import { getInstallId } from './installId';
import { getAccessToken } from './backend/auth';
import type { ChatMode } from '../features/ai/workflowRegistry';
import { buildCoachChatContext } from '../features/ai/agentRuntime';
import { buildKwiltChatSystemPrompt } from '../features/ai/chatVoicePrompt';
import type { ActivityStep } from '../domain/types';
import { richTextToPlainText } from '../ui/richText';
import {
  buildVisualSearchFallbackQuery,
  buildVisualSearchQuery,
  type VisualSearchObjectKind,
} from './arcBannerImageSearchTerms';
import { getActiveActivityAreas } from '../domain/activityAreas';
import { normalizeActivityAiEnrichmentResponse } from './aiActivityEnrichmentResponse';
import {
  isOpenAiQuotaExceeded,
  isOpenAiRateLimited,
  parseKwiltProxyError,
  parseOpenAiError,
} from './aiErrorParsing';
import {
  buildCompressionMetadataMessages,
  buildOpeningTitleMessages,
  COMPRESSION_METADATA_RESPONSE_FORMAT,
  OPENING_THREAD_TITLE_RESPONSE_FORMAT,
  parseCompressionMetadataResponse,
  parseOpeningTitleResponse,
  resolveOpeningThreadTitle,
} from '../features/unifiedChat/threadTitle';
import {
  buildCurrentInformationRequest,
  parseCurrentInformationResponse,
} from '../features/unifiedChat/webSearchResponse';
import {
  buildUnifiedChatAttachmentInspectionRequest,
  parseUnifiedChatAttachmentInspectionResponse,
  type UnifiedChatAttachmentInspectionResult,
} from '../features/unifiedChat/unifiedChatAttachmentInspection';
import type { UnifiedChatAttachment } from '../features/unifiedChat/unifiedChatAttachmentPolicy';
import {
  type AgentLoopMessage,
  type AgentToolCall,
  type AgentToolDefinition,
  type AgentToolExecutionResult,
  type AgentToolLoopResult,
  type KwiltGenerationJobId,
} from '@kwilt/agent-runtime';
import {
  parseOpenAiRuntimeStepResponse,
  parseRuntimeToolCalls,
  resolveRuntimeToolChoice,
  type RuntimeToolChoice,
  toOpenAiLoopMessages,
  toOpenAiRuntimeTools,
} from './aiRuntimeToolTransport';
import { runCoachRuntimeToolLoop } from './runCoachRuntimeToolLoop';
import { shouldConsumeCoachChatCredit } from './coachChatCreditPolicy';
import { readChatCompletionStream } from './aiChatCompletionStream';

export { normalizeActivityAiEnrichmentResponse } from './aiActivityEnrichmentResponse';
export { shouldConsumeCoachChatCredit } from './coachChatCreditPolicy';

const MAX_MESSAGE_CONTENT_LENGTH = 19000;

function truncateMessageContent(content: string, limit: number = MAX_MESSAGE_CONTENT_LENGTH): string {
  if (content.length <= limit) return content;
  return content.slice(0, limit) + '... [content truncated due to size]';
}

export type ActivityAiEnrichment = {
  notes?: string;
  tags?: string[];
  goalId?: string | null;
  areaId?: string | null;
  type?: ActivityType;
  reminderAt?: string | null;
  scheduledDate?: string | null;
  repeatRule?: ActivityRepeatRule | null;
  steps?: Array<{ title: string }>;
  estimateMinutes?: number | null;
  priority?: 1 | 2 | 3 | null;
  difficulty?: ActivityDifficulty;
  place?: {
    placeQuery: string;
    label?: string;
    trigger: 'arrive' | 'leave';
    radiusM: number;
    intent: 'pickup' | 'dropoff' | 'visit' | 'doable_there';
  };
};

export type ActivityAiEnrichmentAction = 'steps' | 'triggers' | 'details';

export type EnrichActivityWithAiParams = {
  /**
   * Optional: the id of the activity being enriched (so we can exclude it from
   * dedupe context when we look at existing activities in the store).
   */
  activityId?: string;
  title: string;
  goalId: string | null;
  activityType?: string;
  existingNotes?: string;
  existingTags?: string[];
  selectedActions?: ActivityAiEnrichmentAction[];
};

export type SuggestActivityTagsWithAiParams = {
  activityTitle: string;
  activityNotes?: string | null;
  goalTitle?: string | null;
  tagHistory?: ActivityTagHistoryIndex;
  maxTags?: number;
};

const sanitizeSuggestedTags = (input: unknown, maxTags: number): string[] => {
  const raw = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const tag = item.trim().replace(/^#/, '');
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= maxTags) break;
  }
  return out;
};

type GenerateArcParams = {
  prompt: string;
  timeHorizon?: string;
  additionalContext?: string;
  /**
   * Optional model override that bypasses the persisted model selection in the app store.
   */
  modelOverride?: string;
};

export type GeneratedArc = Pick<Arc, 'name' | 'narrative' | 'status'> & {
  suggestedForces?: string[];
};

export type ArcRubricJudgeResult = {
  // 0–10 scores
  identityCoherence: number;
  groundedness: number;
  distinctiveness: number;
  feltAccuracy: number; // does it "get" this user? feels personally relevant/true-to-inputs
  readingEase: number; // can the target age band read it smoothly?
  everydayConcreteness: number; // can you picture how it shows up day-to-day?
  clarity: number;
  constraintCompliance: number;
  adoptionLikelihood: number;
  confidence: number; // 0–1
  notes: string[];
};

export type ArcComparisonRubricJudgeResult = {
  results: Array<{
    paradigmId: string;
    paradigmName: string;
    bestArcIndex: number; // 0-based
    // 0–10 scores
    identityCoherence: number;
    groundedness: number;
    distinctiveness: number;
    feltAccuracy: number;
    readingEase: number;
    everydayConcreteness: number;
    clarity: number;
    constraintCompliance: number;
    adoptionLikelihood: number;
    nonParroting: number; // 0–10 (10 = transforms inputs; avoids copying)
    overallRank: number; // 1 = best
    confidence: number; // 0–1
    notes: string[];
  }>;
};

const formatIdealArcExamplesForPrompt = (maxExamples = 4): string => {
  const examples = [
    [
      'Example - The Steady Keeper:',
      '- name: "The Steady Keeper"',
      '- narrative: "You are becoming someone who protects your attention and presence before the day gets away from you. The central shift is choosing what matters without carrying everything at once. Progress looks like naming one clear priority, protecting a quiet pocket of focus, and closing the day with intention."',
    ],
    [
      'Example - The Steady Maker:',
      '- name: "The Steady Maker"',
      '- narrative: "You are becoming someone who turns creative energy into visible work, one finished piece at a time. Your ideas need rhythm, feedback, and the courage to be seen before they feel perfect. Progress looks like opening the rough draft, shipping one small piece, and sharing it with one real person."',
    ],
    [
      'Example - The Patient Parent:',
      '- name: "The Patient Parent"',
      '- narrative: "You are becoming someone who helps home feel safe, steady, and seen. The central shift is treating family life as something you can practice with care, not something left to stress. Progress looks like putting your phone down, listening before reacting, and doing one quiet thing that helps the house feel cared for."',
    ],
    [
      'Example - The Visible Maker:',
      '- name: "The Visible Maker"',
      '- narrative: "You are becoming someone who lets creative work become real by sharing it before it feels finished. The important shift is not having more ideas, but giving one idea enough form and feedback to grow. Progress looks like making a rough piece, showing it to one real person, and returning to the work with what you learned."',
    ],
    [
      'Example - The Courageous Beginner:',
      '- name: "The Courageous Beginner"',
      '- narrative: "You are becoming someone who practices before you feel fully ready. The important shift is letting small honest attempts teach you more than private overthinking ever could. Progress looks like asking one question, making the first rough version, and returning to the work after feedback."',
    ],
  ];

  return examples
    .slice(0, Math.max(0, maxExamples))
    .map((example) => example.join('\n'))
    .join('\n\n')
    .trim();
};

const normalizeNarrative = (value: string): string =>
  value.replace(/\s+/g, ' ').replace(/\n+/g, ' ').trim();

const countWords = (value: string): number => {
  const tokens = value
    .trim()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  return tokens.length;
};

const countSentences = (value: string): number => {
  const normalized = normalizeNarrative(value);
  const chunks = normalized
    // Split on sentence-ending punctuation followed by whitespace/end.
    .split(/[.!?]+(?:\s|$)+/g)
    .map((s) => s.trim())
    .filter(Boolean);
  return chunks.length;
};

const countMeaningfulNameWords = (name: string): number => {
  const tokens = name
    .trim()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);

  // Count tokens that contain letters/numbers; ignore emoji/punctuation-only tokens.
  return tokens.filter((t) => /[\p{L}\p{N}]/u.test(t)).length;
};

const validateGeneratedArc = (arc: GeneratedArc): { ok: boolean; reasons: string[] } => {
  const reasons: string[] = [];
  const name = (arc.name ?? '').trim();
  const narrativeRaw = (arc.narrative ?? '').trim();
  const narrative = normalizeNarrative(narrativeRaw);

  if (!name) {
    reasons.push('missing_name');
  } else {
    const meaningfulWords = countMeaningfulNameWords(name);
    if (meaningfulWords < 2 || meaningfulWords > 5) {
      reasons.push('name_not_2_to_5_words');
    }
    if (name.length > 42) {
      reasons.push('name_too_long');
    }
  }

  if (!narrative) {
    reasons.push('missing_narrative');
  } else {
    if (!/^You are becoming(?:\s|…)/.test(narrative)) {
      reasons.push('narrative_missing_you_are_becoming_prefix');
    }
    const wordCount = countWords(narrative);
    if (wordCount < 35 || wordCount > 65) {
      reasons.push('narrative_word_count_out_of_bounds');
    }
    const sentenceCount = countSentences(narrative);
    if (sentenceCount !== 3) {
      reasons.push('narrative_not_3_sentences');
    }
    if (/\n/.test(narrativeRaw)) {
      reasons.push('narrative_not_single_paragraph');
    }
  }

  if (!arc.status) {
    reasons.push('missing_status');
  }

  return { ok: reasons.length === 0, reasons };
};

const postProcessGeneratedArcs = (arcs: GeneratedArc[]) => {
  const cleaned: GeneratedArc[] = arcs
    .filter((arc) => arc && typeof arc === 'object')
    .map((arc) => ({
      ...arc,
      name: (arc.name ?? '').trim(),
      narrative: normalizeNarrative(String(arc.narrative ?? '')),
      status: (arc.status ?? 'active') as Arc['status'],
      suggestedForces: Array.isArray(arc.suggestedForces)
        ? arc.suggestedForces.map((f) => String(f).trim()).filter(Boolean).slice(0, 4)
        : arc.suggestedForces,
    }))
    .filter((arc) => arc.name.length > 0 && arc.narrative.length > 0);

  const results: Array<GeneratedArc & { _reasons?: string[] }> = [];
  cleaned.forEach((arc) => {
    const verdict = validateGeneratedArc(arc);
    if (verdict.ok) {
      results.push(arc);
    } else {
      results.push({ ...arc, _reasons: verdict.reasons });
    }
  });

  const valid = results.filter((arc) => !arc._reasons) as GeneratedArc[];
  const invalid = results.filter((arc) => arc._reasons) as Array<GeneratedArc & { _reasons: string[] }>;

  return { valid: valid.slice(0, 3), invalid };
};

export type GenerateArcHeroImageParams = {
  arcName: string;
  arcNarrative?: string;
};

const AI_PROXY_BASE_URL_RAW = getEnvVar<string>('aiProxyBaseUrl');
const AI_PROXY_BASE_URL =
  typeof AI_PROXY_BASE_URL_RAW === 'string' ? AI_PROXY_BASE_URL_RAW.trim().replace(/\/+$/, '') : undefined;

// IMPORTANT: all production AI calls must go through the proxy. We intentionally
// do not ship direct OpenAI endpoints or API keys in the client.
const OPENAI_COMPLETIONS_URL = AI_PROXY_BASE_URL
  ? `${AI_PROXY_BASE_URL}/v1/chat/completions`
  : 'https://kwilt.invalid/v1/chat/completions';
const OPENAI_RESPONSES_URL = AI_PROXY_BASE_URL
  ? `${AI_PROXY_BASE_URL}/v1/responses`
  : 'https://kwilt.invalid/v1/responses';
const OPENAI_IMAGES_URL = AI_PROXY_BASE_URL
  ? `${AI_PROXY_BASE_URL}/v1/images/generations`
  : 'https://kwilt.invalid/v1/images/generations';
// Default network timeout for lighter, one-off OpenAI requests (arcs, goals, images).
const OPENAI_TIMEOUT_MS = 15000;
// More generous timeout for conversational coach chat, which sends larger context
// payloads and can legitimately take longer to respond.
const OPENAI_CHAT_TIMEOUT_MS = 45000;
const LOG_PREFIX = '[ai]';

/**
 * Central dev logging helper for AI-related traces.
 *
 * By default this keeps logs **very** quiet so normal FTUE runs only surface
 * high-signal events (errors, summaries) instead of every network call.
 *
 * If you need to debug low-level chat/network behavior again, temporarily
 * flip `AI_DEBUG_VERBOSE` to `true` while working locally.
 */
const AI_DEBUG_VERBOSE = false;

const MUTED_CONTEXT_PREFIXES: string[] = [
  // Chat + workflow flows can be quite verbose; keep their dev logs muted
  // unless explicitly debugging.
  'coachChat:',
  'fetchWithTimeout:',
];

// If the OpenAI account is out of quota, avoid spamming repeated failing calls.
let OPENAI_QUOTA_EXCEEDED = false;
let OPENAI_QUOTA_WARNING_EMITTED = false; // For the detailed quota error log
let OPENAI_QUOTA_FALLBACK_WARNING_EMITTED = false; // For the "using mocks" fallback warning
let OPENAI_QUOTA_RESET_TIMEOUT: ReturnType<typeof setTimeout> | null = null;
let KWILT_PROXY_QUOTA_RETRY_AT: string | null = null;

function isAiQuotaBlocked(): boolean {
  if (!OPENAI_QUOTA_EXCEEDED) return false;
  // If quota exceeded came from our proxy, allow retry when the user is Pro since the
  // server-side limit is higher. The proxy will still return 429 if the Pro cap is hit.
  if (KWILT_PROXY_QUOTA_RETRY_AT && useEntitlementsStore.getState().isPro) {
    return false;
  }
  return true;
}

/**
 * Reset the OpenAI quota exceeded flag (dev-only).
 * Useful for testing after fixing quota issues without restarting the app.
 */
export function resetOpenAiQuotaFlag(): void {
  if (!__DEV__) return;
  OPENAI_QUOTA_EXCEEDED = false;
  OPENAI_QUOTA_WARNING_EMITTED = false;
  OPENAI_QUOTA_FALLBACK_WARNING_EMITTED = false;
  KWILT_PROXY_QUOTA_RETRY_AT = null;
  if (OPENAI_QUOTA_RESET_TIMEOUT) {
    clearTimeout(OPENAI_QUOTA_RESET_TIMEOUT);
    OPENAI_QUOTA_RESET_TIMEOUT = null;
  }
  console.log('[ai] OpenAI quota flag reset. New API calls will be attempted.');
}

/**
 * Check if OpenAI quota is currently marked as exceeded (dev-only).
 */
export function getOpenAiQuotaExceededStatus(): boolean {
  return isAiQuotaBlocked();
}

const isProductionEnvironment = (): boolean => {
  const appEnvironment =
    (Constants.expoConfig?.extra as { environment?: string } | undefined)?.environment ??
    (__DEV__ ? 'development' : 'production');
  return appEnvironment === 'production';
};

export class KwiltAiQuotaExceededError extends Error {
  code: 'quota_exceeded' = 'quota_exceeded';
  retryAt?: string;
  constructor(params?: { message?: string; retryAt?: string }) {
    super(params?.message ?? 'AI quota exceeded');
    this.name = 'KwiltAiQuotaExceededError';
    this.retryAt = params?.retryAt;
  }
}

const markOpenAiQuotaExceeded = (
  context: string,
  status: number,
  errorText: string,
  apiKey?: string
): boolean => {
  if (!isOpenAiQuotaExceeded(status, errorText)) return false;
  OPENAI_QUOTA_EXCEEDED = true;

  // If this is a per-day quota from our proxy, reset the flag automatically at retryAt.
  // This preserves existing "don't spam" behavior without permanently disabling AI.
  const proxy = parseKwiltProxyError(errorText);
  if (proxy?.retryAt) {
    KWILT_PROXY_QUOTA_RETRY_AT = proxy.retryAt;
    const retryAtMs = Date.parse(proxy.retryAt);
    if (Number.isFinite(retryAtMs)) {
      const delayMs = Math.max(0, retryAtMs - Date.now());
      // Cap at 48h to avoid a stuck flag due to a bad timestamp.
      const cappedDelayMs = Math.min(delayMs, 48 * 60 * 60 * 1000);
      if (OPENAI_QUOTA_RESET_TIMEOUT) clearTimeout(OPENAI_QUOTA_RESET_TIMEOUT);
      OPENAI_QUOTA_RESET_TIMEOUT = setTimeout(() => {
        OPENAI_QUOTA_EXCEEDED = false;
        KWILT_PROXY_QUOTA_RETRY_AT = null;
        OPENAI_QUOTA_RESET_TIMEOUT = null;
      }, cappedDelayMs);
    }
  }
  const isProduction = isProductionEnvironment();
  const error = parseOpenAiError(errorText);
  
  // Extract key identifier for troubleshooting
  const keyInfo = apiKey ? describeKey(apiKey) : null;
  
  // Parse quota limit details from error message (e.g., "Rate limit reached for gpt-4o-mini... Limit: 10000 / min")
  const quotaDetails: Record<string, string> = {};
  const message = error.message;
  
  // Extract model name if mentioned
  const modelMatch = message.match(/for\s+([a-z0-9.-]+)\s+/i);
  if (modelMatch) quotaDetails.model = modelMatch[1]!;
  
  // Extract organization ID if mentioned
  const orgMatch = message.match(/organization\s+([a-z0-9-]+)/i);
  if (orgMatch) quotaDetails.organizationId = orgMatch[1]!;
  
  // Extract limit type and values (e.g., "Limit: 10000.000000 / min. Current: 10020.000000 / min")
  const limitMatch = message.match(/Limit:\s*([0-9.]+)\s*\/([^.]*)/i);
  if (limitMatch) {
    quotaDetails.limitValue = limitMatch[1]!;
    quotaDetails.limitUnit = limitMatch[2]!.trim();
  }
  
  const currentMatch = message.match(/Current:\s*([0-9.]+)\s*\/([^.]*)/i);
  if (currentMatch) {
    quotaDetails.currentValue = currentMatch[1]!;
    quotaDetails.currentUnit = currentMatch[2]!.trim();
  }
  
  // Extract limit type (tokens per min, requests per min, etc.)
  if (message.includes('tokens per min') || message.includes('TPM')) {
    quotaDetails.limitType = 'tokens_per_minute';
  } else if (message.includes('requests per min') || message.includes('RPM')) {
    quotaDetails.limitType = 'requests_per_minute';
  } else if (message.includes('tokens per day')) {
    quotaDetails.limitType = 'tokens_per_day';
  } else if (message.includes('requests per day')) {
    quotaDetails.limitType = 'requests_per_day';
  }
  
  if (!OPENAI_QUOTA_WARNING_EMITTED) {
    OPENAI_QUOTA_WARNING_EMITTED = true;
    if (isProduction) {
      // In production, this is a critical error - log it prominently with full details
      console.error(
        `[CRITICAL] OpenAI quota exceeded in production (${context}). ` +
          'This will cause user-facing failures. Check billing/quota immediately.'
      );
      console.error('[CRITICAL] OpenAI quota error details:', {
        apiKey: keyInfo?.present ? `present (length: ${keyInfo.length})` : 'unknown',
        message: error.message,
        type: error.type,
        code: error.code,
        status,
        context,
        quotaDetails: Object.keys(quotaDetails).length > 0 ? quotaDetails : undefined,
        fullResponse: error.raw,
      });
      // TODO: Add error reporting service integration here (e.g., Sentry, Bugsnag)
    } else {
      // In dev, provide helpful guidance with full error details
      console.warn(
        `\n${'='.repeat(80)}\n` +
        `[QUOTA EXCEEDED] OpenAI quota exceeded (${context})\n` +
        `${'='.repeat(80)}`
      );
      console.warn('API Key:', keyInfo?.present ? `present (length: ${keyInfo.length})` : 'unknown');
      console.warn('Error Message:', error.message);
      console.warn('Error Type:', error.type);
      console.warn('Error Code:', error.code);
      console.warn('HTTP Status:', status);
      if (Object.keys(quotaDetails).length > 0) {
        console.warn('\nQuota Limit Details:');
        Object.entries(quotaDetails).forEach(([key, value]) => {
          console.warn(`  ${key}: ${value}`);
        });
      }
      console.warn('\nFull Error Response:', error.raw);
      console.warn(
        `\nTo fix this:\n` +
        `1. Go to https://platform.openai.com/settings/organization/limits\n` +
        `2. Find your API key in settings (do not paste it into logs)\n` +
        `3. Check which limit was exceeded (see details above)\n` +
        `4. Request an increase for that specific limit\n` +
        `${'='.repeat(80)}\n`
      );
    }
  }
  return true;
};

const previewText = (value?: string) => {
  if (!value) {
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length <= 80) {
    return trimmed;
  }
  return `${trimmed.slice(0, 77)}…`;
};

const calculateAgeFromBirthdate = (birthdate?: string): number | null => {
  if (!birthdate) return null;
  const parsedDateKey = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthdate.trim());
  const date = parsedDateKey
    ? new Date(
        Number.parseInt(parsedDateKey[1] ?? '', 10),
        Number.parseInt(parsedDateKey[2] ?? '', 10) - 1,
        Number.parseInt(parsedDateKey[3] ?? '', 10)
      )
    : new Date(birthdate);
  if (Number.isNaN(date.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - date.getFullYear();
  const monthDiff = today.getMonth() - date.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < date.getDate())) {
    age -= 1;
  }
  if (age < 0 || age > 120) {
    return null;
  }
  return age;
};

const describeKey = (key?: string) => {
  if (!key) return { present: false };
  // Never log any portion of the key itself (even in dev). We only track presence + length.
  return { present: true, length: key.length };
};

const devLog = (context: string, details?: Record<string, unknown>) => {
  if (!__DEV__) return;

  if (!AI_DEBUG_VERBOSE) {
    // In non-verbose mode, drop known-noisy debug contexts so FTUE logs stay
    // focused on high-signal messages (like onboarding summaries and errors).
    const shouldMute = MUTED_CONTEXT_PREFIXES.some((prefix) => context.startsWith(prefix));
    if (shouldMute) {
      return;
    }
  }

  if (details) {
    // eslint-disable-next-line no-console
    console.log(`${LOG_PREFIX} ${context}`, details);
  } else {
    // eslint-disable-next-line no-console
    console.log(`${LOG_PREFIX} ${context}`);
  }
};

export const buildUserProfileSummary = (): string | undefined => {
  // Zustand store hook has a getState method we can use outside React components.
  const state = typeof useAppStore.getState === 'function' ? useAppStore.getState() : undefined;
  const profile = state?.userProfile;

  if (!profile) {
    return undefined;
  }

  const parts: string[] = [];

  // Core identity snapshot
  if (profile.fullName) {
    parts.push(`Name: ${profile.fullName}.`);
  }
  const derivedAge = calculateAgeFromBirthdate(profile.birthdate);
  if (typeof derivedAge === 'number') {
    parts.push(`Approximate age: ${derivedAge}.`);
  }
  if (profile.birthdate) {
    parts.push(`Birthdate: ${profile.birthdate}.`);
  }
  if (profile.ageRange) {
    parts.push(`Age range: ${profile.ageRange}.`);
  }
  if (profile.timezone) {
    parts.push(`Timezone: ${profile.timezone}.`);
  }
  if (profile.identitySummary) {
    parts.push(`Identity summary: ${profile.identitySummary}`);
  }
  if (profile.coachContextSummary) {
    parts.push(`Additional context: ${profile.coachContextSummary}`);
  }
  if (profile.focusAreas && profile.focusAreas.length > 0) {
    const labels = profile.focusAreas.map((area) => getFocusAreaLabel(area));
    parts.push(`Focus areas this season: ${labels.join(', ')}.`);
  }

  const communication = profile.communication ?? {};
  if (communication.tone) {
    parts.push(`Prefers ${communication.tone} tone.`);
  }
  if (communication.detailLevel) {
    parts.push(`Prefers ${communication.detailLevel} level of detail.`);
  }
  if (typeof communication.askBeforePushing === 'boolean') {
    parts.push(
      communication.askBeforePushing
        ? 'Ask permission before offering strong challenges.'
        : 'Can handle direct challenges without much preface.'
    );
  }
  if (typeof communication.emojiAllowed === 'boolean') {
    parts.push(
      communication.emojiAllowed
        ? 'Emoji are welcome if they help.'
        : 'Avoid using emoji unless the user uses them first.'
    );
  }
  if (communication.spiritualLanguage) {
    parts.push(`Spiritual language preference: ${communication.spiritualLanguage}.`);
  }

  const visuals = profile.visuals ?? {};
  if (visuals.style) {
    parts.push(`Visual style preference: ${visuals.style}.`);
  }
  if (visuals.palette) {
    parts.push(`Color palette preference: ${visuals.palette}.`);
  }
  if (typeof visuals.prefersPhotography === 'boolean') {
    parts.push(
      visuals.prefersPhotography
        ? 'Prefers photographic imagery when possible.'
        : 'Prefers non-photographic or illustrative imagery.'
    );
  }
  if (typeof visuals.prefersIcons === 'boolean') {
    parts.push('Likes clear, simple iconography in visuals.');
  }

  const accessibility = profile.accessibility ?? {};
  if (typeof accessibility.prefersLargeText === 'boolean' && accessibility.prefersLargeText) {
    parts.push('Prefers larger text and higher readability.');
  }
  if (typeof accessibility.highContrastMode === 'boolean' && accessibility.highContrastMode) {
    parts.push('Prefers high-contrast visuals.');
  }
  if (typeof accessibility.reduceMotion === 'boolean' && accessibility.reduceMotion) {
    parts.push('Prefers reduced motion / fewer animations.');
  }

  const consent = profile.consent ?? {};
  const notifications = profile.notifications ?? {};
  if (typeof notifications.remindersEnabled === 'boolean') {
    parts.push(
      notifications.remindersEnabled
        ? 'Notifications/reminders are enabled.'
        : 'Notifications are currently off per the user.'
    );
  }

  if (typeof consent.personalizedSuggestionsEnabled === 'boolean') {
    parts.push(
      consent.personalizedSuggestionsEnabled
        ? 'User has enabled personalized suggestions.'
        : 'User prefers less personalized, more generic suggestions.'
    );
  }
  if (typeof consent.useHistoryForCoaching === 'boolean') {
    parts.push(
      consent.useHistoryForCoaching
        ? 'You may use past arcs, goals, and to-dos to tailor guidance.'
        : 'Avoid making inferences from detailed historical behavior.'
    );
  }

  if (parts.length === 0) {
    return undefined;
  }

  const text = parts.join(' ');

  // Keep the final summary reasonably compact so prompts stay within bounds.
  const MAX_LENGTH = 600;
  if (text.length <= MAX_LENGTH) {
    return text;
  }

  return `${text.slice(0, MAX_LENGTH - 1)}…`;
};

export type CoachChatTurn = {
  role: 'assistant' | 'user' | 'system';
  content: string;
};

/**
 * Dev-only storage key for inspecting raw Kwilt Coach conversations from the
 * in-app DevTools screen. This is intentionally not used for any production
 * features and is gated by `__DEV__` so we don't accumulate unbounded history
 * in release builds.
 */
export const DEV_COACH_CHAT_HISTORY_STORAGE_KEY = 'kwilt-dev-coach-history-v1';

export type DevCoachChatFeedback = {
  id: string;
  createdAt: string;
  note: string;
};

export type DevCoachChatLogEntry = {
  id: string;
  timestamp: string;
  mode?: ChatMode;
  /**
   * Optional workflow metadata for chats that are running under a concrete
   * WorkflowDefinition (for example, first-time onboarding v2).
   */
  workflowDefinitionId?: string;
  workflowInstanceId?: string;
  workflowStepId?: string;
  /**
   * Optional human-readable launch context summary string passed into the
   * chat as a hidden system message. This is useful when reviewing dev
   * history so we can see which screen/intent launched the coach.
   */
  launchContextSummary?: string;
  messages: CoachChatTurn[];
  /**
   * Optional dev feedback notes attached from the DevTools screen. These are
   * never sent to the model; they exist purely so we can aggregate workflow
   * edits from real conversations.
   */
  feedback?: DevCoachChatFeedback[];
};

const MAX_DEV_CHAT_HISTORY_ENTRIES = 50;

export type CoachChatOptions = {
  mode?: ChatMode;
  workflowDefinitionId?: string;
  workflowInstanceId?: string;
  workflowStepId?: string;
  launchContextSummary?: string;
  /**
   * Whether the shared coach service may attach its broad user-profile summary.
   * Defaults to true for legacy coach flows. Unified Chat sets this false and
   * supplies only request-scoped evidence through launchContextSummary.
   */
  includeUserProfileContext?: boolean;
  /** Use hosted web search and require inspectable HTTPS citations. */
  webSearch?: boolean;
  /** Internal structured-output contract used by native-owned workflows. */
  responseFormat?: Record<string, unknown>;
  /** Bounded response ceiling for short conversational turns. */
  maxOutputTokens?: number;
  signal?: AbortSignal;
  /** Cumulative plain-text response snapshots. Structured and tool requests remain buffered. */
  onTextUpdate?: (text: string) => void;
  aiJob?: KwiltAiJob;
  /**
   * Internal orchestration calls may share the user turn's credit only when
   * they use the lightweight-helper job. Ordinary callers must omit this.
   */
  creditPolicy?: 'user_turn' | 'internal_helper';
  runtimeTools?: readonly AgentToolDefinition[];
  /** Require the first model step to use one of the supplied runtime tools. */
  runtimeToolChoice?: RuntimeToolChoice;
  executeRuntimeTool?: (
    call: AgentToolCall,
    tool: AgentToolDefinition,
  ) => Promise<AgentToolExecutionResult>;
  runtimeMaxRounds?: number;
  runtimeMaxToolCalls?: number;
  onRuntimeToolLoopComplete?: (result: AgentToolLoopResult) => void;
  /**
   * Optional paywall attribution used when generative credits are exhausted.
   * If omitted, we fall back to 'unknown'.
   */
  paywallSource?: PaywallSource;
  conversationTitlePolicy?: {
    suggestFromOpening: boolean;
    refreshFromSummary: boolean;
    generateOpeningTitle?: (turns: CoachChatTurn[]) => Promise<string | null>;
    onSuggestedTitle: (title: string, source: 'opening' | 'summary') => void | Promise<void>;
  };
};

export function resolveCoachChatMaxOutputTokens(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Math.max(32, Math.min(1_200, Math.floor(value)));
}

type KwiltAiJob = KwiltGenerationJobId;

function getCoachAiJob(options?: CoachChatOptions): KwiltAiJob {
  if (options?.webSearch) return 'current_information';
  if (options?.aiJob) return options.aiJob;

  const stepId = options?.workflowStepId ?? '';
  if (options?.mode === 'arcCreation' || stepId === 'agent_generate_arc' || stepId === 'aspiration_generate') {
    return 'arc_generation';
  }
  if (options?.mode === 'goalCreation' || stepId === 'agent_generate_goals') {
    return 'goal_generation';
  }
  if (options?.mode === 'activityCreation' || stepId === 'agent_generate_activities') {
    return 'activity_generation';
  }
  if (stepId === 'arc_insights_generate') {
    return 'arc_generation';
  }

  return 'default_chat';
}

export const COACH_CONVERSATION_SUMMARY_PREFIX = 'kwilt-coach-summary:v1:';

export type CoachConversationSummaryRecordV1 = {
  version: 1;
  updatedAt: string;
  summary: string;
  /**
   * How many "eligible" non-system turns have already been summarized.
   * Eligible turns are all non-system turns except the most recent window.
   */
  summarizedEligibleCount: number;
};

export const buildCoachConversationSummaryStorageKey = (opts?: CoachChatOptions): string => {
  const mode = opts?.mode ?? 'default';
  const workflowId = opts?.workflowInstanceId ?? opts?.workflowDefinitionId;
  if (workflowId) {
    return `${COACH_CONVERSATION_SUMMARY_PREFIX}${mode}:workflow:${workflowId}`;
  }
  const seed = (opts?.launchContextSummary ?? '').trim();
  if (!seed) {
    return `${COACH_CONVERSATION_SUMMARY_PREFIX}${mode}:anonymous`;
  }
  // Fast deterministic hash (djb2) to avoid huge keys.
  let hash = 5381;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 33) ^ seed.charCodeAt(i);
  }
  const hex = (hash >>> 0).toString(16);
  return `${COACH_CONVERSATION_SUMMARY_PREFIX}${mode}:launch:${hex}`;
};

export async function loadCoachConversationSummaryRecord(
  opts?: CoachChatOptions
): Promise<CoachConversationSummaryRecordV1 | null> {
  try {
    const key = buildCoachConversationSummaryStorageKey(opts);
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CoachConversationSummaryRecordV1> | null;
    if (!parsed || parsed.version !== 1) return null;
    if (typeof parsed.summary !== 'string') return null;
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      summary: parsed.summary,
      summarizedEligibleCount:
        typeof parsed.summarizedEligibleCount === 'number' ? parsed.summarizedEligibleCount : 0,
    };
  } catch {
    return null;
  }
}

export async function saveCoachConversationSummaryRecord(
  record: CoachConversationSummaryRecordV1,
  opts?: CoachChatOptions
): Promise<void> {
  try {
    const key = buildCoachConversationSummaryStorageKey(opts);
    await AsyncStorage.setItem(key, JSON.stringify(record));
  } catch {
    // Ignore persistence errors; chat should still work.
  }
}

const appendDevCoachChatHistory = async (
  snapshot: Omit<DevCoachChatLogEntry, 'id'>
): Promise<void> => {
  if (!__DEV__) return;

  try {
    const raw = await AsyncStorage.getItem(DEV_COACH_CHAT_HISTORY_STORAGE_KEY);
    const existing: DevCoachChatLogEntry[] = raw ? JSON.parse(raw) : [];
    const nextEntry: DevCoachChatLogEntry = {
      id: `${snapshot.timestamp}-${existing.length + 1}`,
      ...snapshot,
    };
    const next = [...existing, nextEntry];
    const trimmed =
      next.length > MAX_DEV_CHAT_HISTORY_ENTRIES
        ? next.slice(next.length - MAX_DEV_CHAT_HISTORY_ENTRIES)
        : next;
    await AsyncStorage.setItem(
      DEV_COACH_CHAT_HISTORY_STORAGE_KEY,
      JSON.stringify(trimmed)
    );
  } catch (err) {
    // Dev-only surface; avoid crashing if history logging fails.
    console.warn('Failed to append dev coach chat history', err);
  }
};

type CoachToolName =
  | 'get_user_profile'
  | 'set_user_profile'
  | 'enter_focus_mode'
  | 'schedule_activity_on_calendar'
  | 'schedule_activity_chunks_on_calendar'
  | 'activity_steps_edit'
  | 'update_activity_fields';

type CoachToolCall = {
  id: string;
  function: {
    name: CoachToolName;
    arguments: string;
  };
};

type OpenAiToolMessage = {
  role: 'assistant';
  tool_calls?: CoachToolCall[];
  content?: string | null;
};

const buildCoachToolsForMode = (mode?: ChatMode) => {
  // Profile tools are intentionally restricted to Arc creation. First-time
  // onboarding now collects identity data through workflow-driven cards
  // instead of allowing the model to freestyle reads/writes.
  const shouldExposeProfileTools = mode === 'arcCreation';
  const shouldExposeActivityTools = mode === 'activityGuidance';
  if (!shouldExposeProfileTools && !shouldExposeActivityTools) {
    return undefined;
  }

  const ageRangeEnum: AgeRange[] = [
    'under-18',
    '18-24',
    '25-34',
    '35-44',
    '45-54',
    '55-64',
    '65-plus',
    'prefer-not-to-say',
  ];

  const tools: Array<Record<string, unknown>> = [];

  if (shouldExposeProfileTools) {
    tools.push(
      {
        type: 'function',
        function: {
          name: 'get_user_profile' as CoachToolName,
          description:
            'Read the user profile fields that are relevant for coaching tone and examples, such as age range.',
          parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'set_user_profile' as CoachToolName,
          description:
            'Update parts of the user profile such as name or age range. Use this only when the user has clearly provided or confirmed the information.',
          parameters: {
            type: 'object',
            properties: {
              ageRange: {
                type: 'string',
                enum: ageRangeEnum,
                description:
                  'User age range bucket, used only to tune tone and examples, not to make assumptions.',
              },
              fullName: {
                type: 'string',
                description: 'Preferred name the user wants the coach to use in conversations.',
              },
            },
            additionalProperties: false,
          },
        },
      }
    );
  }

  if (shouldExposeActivityTools) {
    tools.push(
      {
        type: 'function',
        function: {
          name: 'enter_focus_mode' as CoachToolName,
          description:
            'Open Focus Mode for the currently focused to-do. This will open the focus sheet in the UI; the user still confirms starting the timer.',
          parameters: {
            type: 'object',
            properties: {
              activityId: { type: 'string' },
              minutes: {
                type: 'number',
                description: 'Suggested focus duration in minutes (optional).',
              },
            },
            required: ['activityId'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'schedule_activity_on_calendar' as CoachToolName,
          description:
            'Open the calendar scheduling sheet for the focused to-do, optionally prefilled with a start time and duration. The user still confirms creating the calendar event.',
          parameters: {
            type: 'object',
            properties: {
              activityId: { type: 'string' },
              startAtISO: {
                type: 'string',
                description: 'Suggested ISO timestamp for the event start (optional).',
              },
              durationMinutes: {
                type: 'number',
                description: 'Suggested event duration in minutes (optional).',
              },
            },
            required: ['activityId'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'schedule_activity_chunks_on_calendar' as CoachToolName,
          description:
            'Create multiple calendar events for the focused to-do by splitting it into smaller time chunks. Use only after the user explicitly agrees to schedule chunks on their calendar.',
          parameters: {
            type: 'object',
            properties: {
              activityId: { type: 'string' },
              chunks: {
                type: 'array',
                minItems: 2,
                maxItems: 10,
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    startAtISO: { type: 'string' },
                    durationMinutes: { type: 'number' },
                  },
                  required: ['title', 'startAtISO', 'durationMinutes'],
                  additionalProperties: false,
                },
              },
            },
            required: ['activityId', 'chunks'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'activity_steps_edit' as CoachToolName,
          description:
            'Add/modify/remove steps on a to-do. Use replace to set the full list, append to add new ones, update to edit one step, remove to delete one by index.',
          parameters: {
            type: 'object',
            properties: {
              activityId: { type: 'string' },
              operation: {
                type: 'string',
                enum: ['replace', 'append', 'update', 'remove'],
              },
              steps: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    isOptional: { type: 'boolean' },
                  },
                  required: ['title'],
                  additionalProperties: false,
                },
              },
              index: { type: 'number', description: '0-based step index (for update/remove).' },
              step: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  isOptional: { type: 'boolean' },
                  completed: {
                    type: 'boolean',
                    description:
                      'Request to mark a step complete/incomplete. This will trigger a user confirmation in the UI before applying.',
                  },
                },
                additionalProperties: false,
              },
            },
            required: ['activityId', 'operation'],
            additionalProperties: false,
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'update_activity_fields' as CoachToolName,
          description:
            'Update one or more top-level fields on a to-do (e.g. title, notes, estimateMinutes, priority, difficulty, tags, scheduledDate, type). Use this when the user asks to change a property of the to-do itself, NOT its steps.',
          parameters: {
            type: 'object',
            properties: {
              activityId: { type: 'string' },
              fields: {
                type: 'object',
                description: 'Key-value pairs of fields to update.',
                properties: {
                  title: { type: 'string', description: 'New title for the to-do.' },
                  notes: { type: 'string', description: 'New notes (replaces existing).' },
                  estimateMinutes: {
                    type: ['number', 'null'],
                    description: 'Estimated duration in minutes, or null to clear.',
                  },
                  priority: {
                    type: ['integer', 'null'],
                    enum: [1, 2, 3, null],
                    description: 'Priority bucket (1 = highest, 3 = lowest, null to clear).',
                  },
                  difficulty: {
                    type: ['string', 'null'],
                    enum: ['very_easy', 'easy', 'medium', 'hard', 'very_hard', null],
                    description: 'Difficulty level, or null to clear.',
                  },
                  tags: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Full replacement list of tags.',
                  },
                  scheduledDate: {
                    type: ['string', 'null'],
                    description: 'ISO date string (YYYY-MM-DD) or null to clear.',
                  },
                  type: {
                    type: 'string',
                    enum: ['task', 'checklist', 'shopping_list', 'instructions', 'plan'],
                    description: 'To-do type.',
                  },
                },
                additionalProperties: false,
              },
            },
            required: ['activityId', 'fields'],
            additionalProperties: false,
          },
        },
      }
    );
  }

  return tools;
};

const runCoachTool = async (tool: CoachToolCall) => {
  const name = tool.function.name;
  let args: unknown;
  try {
    args = tool.function.arguments ? JSON.parse(tool.function.arguments) : {};
  } catch (err) {
    devLog('coachTool:args-parse-error', {
      name,
      raw: tool.function.arguments,
      error: err instanceof Error ? err.message : String(err),
    });
    args = {};
  }

  const state = typeof useAppStore.getState === 'function' ? useAppStore.getState() : undefined;

  if (!state) {
    return { ok: false, error: 'Store unavailable' };
  }

  if (name === 'get_user_profile') {
    const profile = state.userProfile ?? null;
    return {
      ok: true,
      profile,
    };
  }

  if (name === 'set_user_profile') {
    const payload = (args as { ageRange?: AgeRange | null; fullName?: string | null }) ?? {};
    if (typeof payload.ageRange === 'string' || typeof payload.fullName === 'string') {
      state.updateUserProfile((current) => ({
        ...current,
        ageRange: typeof payload.ageRange === 'string' ? (payload.ageRange as AgeRange) : current.ageRange,
        fullName:
          typeof payload.fullName === 'string' && payload.fullName.trim().length > 0
            ? payload.fullName.trim()
            : current.fullName,
      }));
    }
    const updated = typeof useAppStore.getState === 'function' ? useAppStore.getState() : state;
    return {
      ok: true,
      profile: updated.userProfile ?? null,
    };
  }

  if (name === 'enter_focus_mode') {
    const payload = (args as { activityId?: string; minutes?: number }) ?? {};
    const activityId = typeof payload.activityId === 'string' ? payload.activityId : '';
    if (!activityId) return { ok: false, error: 'Missing activityId' };

    const activity = state.activities.find((a) => a.id === activityId) ?? null;
    if (!activity) return { ok: false, error: 'To-do not found' };

    const minutes =
      typeof payload.minutes === 'number' && Number.isFinite(payload.minutes)
        ? Math.max(1, Math.round(payload.minutes))
        : undefined;
    state.enqueueAgentHostAction({
      objectType: 'activity',
      objectId: activityId,
      type: 'openFocusMode',
      minutes,
    });
    return { ok: true, queued: 'openFocusMode', activityId, minutes };
  }

  if (name === 'schedule_activity_on_calendar') {
    const payload =
      (args as { activityId?: string; startAtISO?: string; durationMinutes?: number }) ?? {};
    const activityId = typeof payload.activityId === 'string' ? payload.activityId : '';
    if (!activityId) return { ok: false, error: 'Missing activityId' };

    const activity = state.activities.find((a) => a.id === activityId) ?? null;
    if (!activity) return { ok: false, error: 'To-do not found' };

    const startAtISO = typeof payload.startAtISO === 'string' ? payload.startAtISO : undefined;
    const durationMinutes =
      typeof payload.durationMinutes === 'number' && Number.isFinite(payload.durationMinutes)
        ? Math.max(5, Math.round(payload.durationMinutes))
        : undefined;
    state.enqueueAgentHostAction({
      objectType: 'activity',
      objectId: activityId,
      type: 'openCalendar',
      startAtISO,
      durationMinutes,
    });
    return { ok: true, queued: 'openCalendar', activityId, startAtISO, durationMinutes };
  }

  if (name === 'schedule_activity_chunks_on_calendar') {
    const payload =
      (args as {
        activityId?: string;
        chunks?: Array<{ title?: string; startAtISO?: string; durationMinutes?: number }>;
      }) ?? {};
    const activityId = typeof payload.activityId === 'string' ? payload.activityId : '';
    if (!activityId) return { ok: false, error: 'Missing activityId' };

    const activity = state.activities.find((a) => a.id === activityId) ?? null;
    if (!activity) return { ok: false, error: 'To-do not found' };

    if (Platform.OS === 'web') {
      return { ok: false, error: 'Calendar scheduling is not available on web.' };
    }

    const chunks = Array.isArray(payload.chunks) ? payload.chunks : [];
    const normalized = chunks
      .map((c) => ({
        title: typeof c.title === 'string' ? c.title.trim() : '',
        startAtISO: typeof c.startAtISO === 'string' ? c.startAtISO.trim() : '',
        durationMinutes:
          typeof c.durationMinutes === 'number' && Number.isFinite(c.durationMinutes)
            ? Math.max(5, Math.round(c.durationMinutes))
            : 0,
      }))
      .filter((c) => c.title.length > 0 && c.startAtISO.length > 0 && c.durationMinutes > 0)
      .slice(0, 10);

    if (normalized.length < 2) {
      return { ok: false, error: 'Need at least 2 valid chunks with title/startAtISO/durationMinutes.' };
    }

    try {
      const permissions = await Calendar.getCalendarPermissionsAsync();
      const hasPermission = permissions.status === 'granted';
      if (!hasPermission) {
        const requested = await Calendar.requestCalendarPermissionsAsync();
        if (requested.status !== 'granted') {
          return { ok: false, error: 'Calendar permission denied.' };
        }
      }

      let calendarId: string | null = null;
      try {
        const defaultCal = await Calendar.getDefaultCalendarAsync();
        calendarId = defaultCal?.id ?? null;
      } catch {
        calendarId = null;
      }
      if (!calendarId) {
        const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
        calendarId = calendars[0]?.id ?? null;
      }
      if (!calendarId) {
        return { ok: false, error: 'No writable calendar found.' };
      }

      const goalTitle =
        activity.goalId ? state.goals.find((g) => g.id === activity.goalId)?.title ?? null : null;
      const notesBase = [goalTitle ? `Goal: ${goalTitle}` : null, `To-do: ${activity.title}`]
        .filter(Boolean)
        .join('\n');

      const createdEventIds: string[] = [];
      for (const chunk of normalized) {
        const startAt = new Date(chunk.startAtISO);
        if (Number.isNaN(startAt.getTime())) continue;
        const endAt = new Date(startAt.getTime() + chunk.durationMinutes * 60_000);
        const eventId = await Calendar.createEventAsync(calendarId, {
          title: chunk.title,
          startDate: startAt,
          endDate: endAt,
          notes: notesBase,
        });
        if (typeof eventId === 'string') {
          createdEventIds.push(eventId);
        }
      }

      return {
        ok: true,
        calendarId,
        createdCount: createdEventIds.length,
        eventIds: createdEventIds,
      };
    } catch (err) {
      return {
        ok: false,
        error: 'Failed to create calendar events.',
        details: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (name === 'activity_steps_edit') {
    const payload =
      (args as {
        activityId?: string;
        operation?: 'replace' | 'append' | 'update' | 'remove';
        steps?: Array<{ title: string; isOptional?: boolean }>;
        index?: number;
        step?: { title?: string; isOptional?: boolean; completed?: boolean };
      }) ?? {};

    const activityId = typeof payload.activityId === 'string' ? payload.activityId : '';
    if (!activityId) return { ok: false, error: 'Missing activityId' };
    const activity = state.activities.find((a) => a.id === activityId) ?? null;
    if (!activity) return { ok: false, error: 'To-do not found' };

    const operation = payload.operation;
    if (!operation) return { ok: false, error: 'Missing operation' };

    const createStep = (params: { title: string; isOptional?: boolean }): ActivityStep => {
      const title = String(params.title ?? '').trim();
      const isOptional = Boolean(params.isOptional);
      return {
        id: `step-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`,
        title,
        isOptional,
        completedAt: null,
        orderIndex: null,
      };
    };

    const normalizeOrder = (steps: ActivityStep[]): ActivityStep[] =>
      steps.map((s, idx) => ({ ...s, orderIndex: idx }));

    let updatedSteps: ActivityStep[] = Array.isArray(activity.steps) ? [...activity.steps] : [];

    if (operation === 'replace') {
      const incoming = Array.isArray(payload.steps) ? payload.steps : [];
      const next = incoming
        .map((s) => ({ title: String(s.title ?? '').trim(), isOptional: Boolean(s.isOptional) }))
        .filter((s) => s.title.length > 0)
        .slice(0, 24)
        .map((s) => createStep(s));
      updatedSteps = normalizeOrder(next);
    } else if (operation === 'append') {
      const incoming = Array.isArray(payload.steps) ? payload.steps : [];
      const additions = incoming
        .map((s) => ({ title: String(s.title ?? '').trim(), isOptional: Boolean(s.isOptional) }))
        .filter((s) => s.title.length > 0)
        .slice(0, 12)
        .map((s) => createStep(s));
      updatedSteps = normalizeOrder([...updatedSteps, ...additions]);
    } else if (operation === 'remove') {
      const index =
        typeof payload.index === 'number' && Number.isFinite(payload.index)
          ? Math.floor(payload.index)
          : -1;
      if (index < 0 || index >= updatedSteps.length) {
        return { ok: false, error: 'Invalid index for remove' };
      }
      updatedSteps = normalizeOrder(updatedSteps.filter((_, idx) => idx !== index));
    } else if (operation === 'update') {
      const index =
        typeof payload.index === 'number' && Number.isFinite(payload.index)
          ? Math.floor(payload.index)
          : -1;
      if (index < 0 || index >= updatedSteps.length) {
        return { ok: false, error: 'Invalid index for update' };
      }
      const patch = payload.step ?? {};

      // If the agent is requesting a completion toggle, require explicit user confirmation.
      if (typeof patch.completed === 'boolean') {
        state.enqueueAgentHostAction({
          objectType: 'activity',
          objectId: activityId,
          type: 'confirmStepCompletion',
          stepIndex: index,
          completed: patch.completed,
        });
        return {
          ok: true,
          queued: 'confirmStepCompletion',
          requiresUserConfirmation: true,
          applied: false,
          activityId,
          stepIndex: index,
          completed: patch.completed,
        };
      }

      updatedSteps = normalizeOrder(
        updatedSteps.map((s, idx) => {
          if (idx !== index) return s;
          const nextTitle =
            typeof patch.title === 'string' && patch.title.trim().length > 0
              ? patch.title.trim()
              : s.title;
          const nextOptional = typeof patch.isOptional === 'boolean' ? patch.isOptional : s.isOptional;
          return { ...s, title: nextTitle, isOptional: nextOptional };
        })
      );
    } else {
      return { ok: false, error: `Unknown operation: ${String(operation)}` };
    }

    state.updateActivity(activityId, (prev) => ({
      ...prev,
      steps: updatedSteps,
      updatedAt: new Date().toISOString(),
    }));

    return { ok: true, activityId, operation, stepCount: updatedSteps.length };
  }

  if (name === 'update_activity_fields') {
    const payload =
      (args as {
        activityId?: string;
        fields?: Record<string, unknown>;
      }) ?? {};

    const activityId = typeof payload.activityId === 'string' ? payload.activityId : '';
    if (!activityId) return { ok: false, error: 'Missing activityId' };
    const activity = state.activities.find((a) => a.id === activityId) ?? null;
    if (!activity) return { ok: false, error: 'To-do not found' };

    const fields = payload.fields;
    if (!fields || typeof fields !== 'object') return { ok: false, error: 'Missing fields' };

    const patch: Record<string, unknown> = {};

    if (typeof fields.title === 'string' && fields.title.trim().length > 0) {
      patch.title = fields.title.trim();
    }
    if (typeof fields.notes === 'string') {
      patch.notes = fields.notes;
    }
    if (fields.estimateMinutes === null) {
      patch.estimateMinutes = null;
    } else if (
      typeof fields.estimateMinutes === 'number' &&
      Number.isFinite(fields.estimateMinutes)
    ) {
      patch.estimateMinutes = Math.max(1, Math.round(fields.estimateMinutes));
    }
    if (fields.priority === null) {
      patch.priority = undefined;
    } else if (
      typeof fields.priority === 'number' &&
      [1, 2, 3].includes(fields.priority)
    ) {
      patch.priority = fields.priority as 1 | 2 | 3;
    }
    const validDifficulties: ActivityDifficulty[] = [
      'very_easy', 'easy', 'medium', 'hard', 'very_hard',
    ];
    if (fields.difficulty === null) {
      patch.difficulty = undefined;
    } else if (
      typeof fields.difficulty === 'string' &&
      validDifficulties.includes(fields.difficulty as ActivityDifficulty)
    ) {
      patch.difficulty = fields.difficulty as ActivityDifficulty;
    }
    if (Array.isArray(fields.tags)) {
      patch.tags = fields.tags
        .filter((t): t is string => typeof t === 'string')
        .map((t) => t.trim())
        .filter((t) => t.length > 0);
    }
    if (fields.scheduledDate === null) {
      patch.scheduledDate = null;
    } else if (typeof fields.scheduledDate === 'string' && fields.scheduledDate.trim().length > 0) {
      patch.scheduledDate = fields.scheduledDate.trim();
    }
    const validTypes: ActivityType[] = ['task', 'checklist', 'shopping_list', 'instructions', 'plan'];
    if (
      typeof fields.type === 'string' &&
      validTypes.includes(fields.type as ActivityType)
    ) {
      patch.type = fields.type as ActivityType;
    }

    if (Object.keys(patch).length === 0) {
      return { ok: false, error: 'No valid fields to update' };
    }

    state.updateActivity(activityId, (prev) => ({
      ...prev,
      ...patch,
      updatedAt: new Date().toISOString(),
    }));

    return { ok: true, activityId, updatedFields: Object.keys(patch) };
  }

  return { ok: false, error: `Unknown tool: ${name}` };
};

export async function generateArcs(params: GenerateArcParams): Promise<GeneratedArc[]> {
  if (isAiQuotaBlocked()) {
    // In production, quota issues should fail loudly, not silently degrade to mocks
    if (isProductionEnvironment()) {
      throw new Error(
        'OpenAI API quota exceeded. Please check billing and quota limits. ' +
          'This is a critical production issue that requires immediate attention.'
      );
    }
    // In dev, fall back to mocks for easier testing, but log it so user knows what's happening
    if (__DEV__) {
      // Only log once per session to avoid spam, but make it visible
      if (!OPENAI_QUOTA_FALLBACK_WARNING_EMITTED) {
        console.warn(
          `\n${'='.repeat(80)}\n` +
          `[ai] ⚠️  OpenAI QUOTA EXCEEDED - Using MOCK responses\n` +
          `${'='.repeat(80)}\n` +
          `All Arc generation is falling back to mock arcs because the quota exceeded flag is set.\n` +
          `This flag persists until you restart the app or call resetOpenAiQuotaFlag().\n\n` +
          `To fix:\n` +
          `  1. Check terminal logs above for the original quota error details\n` +
          `  2. Fix the quota issue in OpenAI dashboard\n` +
          `  3. Restart the app OR call resetOpenAiQuotaFlag() in dev console\n` +
          `${'='.repeat(80)}\n`
        );
        OPENAI_QUOTA_FALLBACK_WARNING_EMITTED = true;
      }
      devLog('generateArcs:quota-exceeded-fallback', {
        usingMocks: true,
        reason: 'OPENAI_QUOTA_EXCEEDED flag is set from previous error',
        note: 'Restart app or fix quota to get real AI-generated arcs',
      });
    }
    return mockGenerateArcs(params);
  }
  const apiKey = resolveOpenAiApiKey();
  devLog('generateArcs:init', {
    promptPreview: previewText(params.prompt),
    timeHorizon: params.timeHorizon ?? 'unspecified',
    additionalContextPreview: previewText(params.additionalContext),
    modelOverride: params.modelOverride,
  });
  devLog('generateArcs:apiKey', describeKey(apiKey));
  if (!apiKey) {
    console.warn('OPENAI_API_KEY missing – using mock arc suggestions.');
    devLog('generateArcs:fallback-no-key', { reason: 'missing_api_key' });
    return mockGenerateArcs(params);
  }

  try {
    const attempts: Array<{ attempt: number; arcs: GeneratedArc[]; invalidCount: number }> = [];
    let lastInvalidSummary: string | null = null;

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const result = await requestOpenAiArcs(params, apiKey, {
        attempt,
        repairHint: lastInvalidSummary ?? undefined,
        modelOverride: params.modelOverride,
      });
      const { valid, invalid } = postProcessGeneratedArcs(result);
      attempts.push({ attempt, arcs: valid, invalidCount: invalid.length });

      if (valid.length >= 2 || (valid.length >= 1 && attempt === 2)) {
        devLog('generateArcs:success', {
          suggestionCount: valid.length,
          attempt,
          invalidCount: invalid.length,
        });
        return valid;
      }

      const invalidReasons = invalid
        .flatMap((arc) => arc._reasons ?? [])
        .reduce<Record<string, number>>((acc, reason) => {
          acc[reason] = (acc[reason] ?? 0) + 1;
          return acc;
        }, {});
      lastInvalidSummary = `Previous output violated constraints: ${Object.entries(invalidReasons)
        .map(([key, count]) => `${key}(${count})`)
        .join(', ')}. Regenerate with strict compliance.`;
      devLog('generateArcs:retry', { attempt, invalidReasons });
    }

    // Should not reach here; fallback to last attempt if it did.
    const last = attempts[attempts.length - 1];
    if (last?.arcs?.length) {
      return last.arcs;
    }
    return mockGenerateArcs(params);
  } catch (err) {
    console.warn('OpenAI request failed, falling back to mock arcs.', err);
    logNetworkErrorDetails('arcs', err);
    devLog('generateArcs:error', {
      message: err instanceof Error ? err.message : String(err),
      name: err instanceof Error ? err.name : undefined,
    });
    return mockGenerateArcs(params);
  }
}

type JudgeArcRubricParams = {
  responseSummary: string;
  ageBand?: string;
  paradigmName: string;
  arc: Pick<GeneratedArc, 'name' | 'narrative'>;
  judgeModelOverride?: string;
};

/**
 * AI judge for rubric scoring. Uses a small/cheap model by default (unless overridden)
 * and returns strictly structured JSON scores.
 */
export async function judgeArcRubric(
  params: JudgeArcRubricParams
): Promise<ArcRubricJudgeResult | null> {
  // Judge functions are dev-only (Arc Testing), so returning null is acceptable
  if (isAiQuotaBlocked()) {
    return null;
  }
  const apiKey = resolveOpenAiApiKey();
  if (!apiKey) {
    return null;
  }

  const model: string = params.judgeModelOverride ?? 'gpt-4o-mini';
  const systemPrompt =
    'You are a strict evaluator for Kwilt Identity Arcs. ' +
    'Score each dimension from 0 to 10, where 10 is excellent. ' +
    'Be consistent across candidates. ' +
    'Prefer grounded, concrete language; penalize cliché or generic self-help phrasing. ' +
    'If ageBand indicates a teen, be stricter about readability and concreteness.';

  const userPrompt = [
    'Evaluate this Arc candidate using the rubric below. Return JSON only.',
    '',
    `Age band: ${params.ageBand ?? 'unknown'}`,
    `Paradigm: ${params.paradigmName}`,
    '',
    'User signals summary:',
    params.responseSummary,
    '',
    'Arc candidate:',
    `- name: ${params.arc.name}`,
    `- narrative: ${richTextToPlainText(String(params.arc.narrative ?? ''))}`,
    '',
    'Rubric definitions:',
    '- identityCoherence: single clear identity spine; stable over years; not a trait salad.',
    '- groundedness: ordinary-life concrete scene; minimal abstraction; no guru/cosmic/corporate tone.',
    '- distinctiveness: feels specific to this user; not interchangeable across people.',
    '- feltAccuracy: feels true to the user signals; the user would say "yes, that’s me / that’s what I mean" (not generic).',
    '- readingEase: easy to read for this age band; short sentences; minimal jargon.',
    '- everydayConcreteness: you can picture it in daily life; specific verbs/contexts; not just abstractions.',
    '- clarity: precise wording; avoids vague terms; name is legible and identity-like.',
    '- constraintCompliance: obeys format constraints (name 2-5 words; narrative starts "You are becoming"; exactly 3 sentences; 35-65 words; single paragraph).',
    '- adoptionLikelihood: how likely a real user would tap "Yes, I’d love to become like this".',
    '',
    'Notes:',
    '- Provide 2–5 short notes explaining major deductions (if any).',
    '- confidence: 0–1 (how confident you are in the scoring given the inputs).',
  ].join('\n');

  const body = {
    model,
    temperature: 0.1,
    max_tokens: 450,
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'arc_rubric_scores',
        schema: {
          type: 'object',
          properties: {
            identityCoherence: { type: 'number', minimum: 0, maximum: 10 },
            groundedness: { type: 'number', minimum: 0, maximum: 10 },
            distinctiveness: { type: 'number', minimum: 0, maximum: 10 },
            feltAccuracy: { type: 'number', minimum: 0, maximum: 10 },
            readingEase: { type: 'number', minimum: 0, maximum: 10 },
            everydayConcreteness: { type: 'number', minimum: 0, maximum: 10 },
            clarity: { type: 'number', minimum: 0, maximum: 10 },
            constraintCompliance: { type: 'number', minimum: 0, maximum: 10 },
            adoptionLikelihood: { type: 'number', minimum: 0, maximum: 10 },
            confidence: { type: 'number', minimum: 0, maximum: 1 },
            notes: {
              type: 'array',
              items: { type: 'string' },
              minItems: 0,
              maxItems: 6,
            },
          },
          required: [
            'identityCoherence',
            'groundedness',
            'distinctiveness',
            'feltAccuracy',
            'readingEase',
            'everydayConcreteness',
            'clarity',
            'constraintCompliance',
            'adoptionLikelihood',
            'confidence',
            'notes',
          ],
          additionalProperties: false,
        },
      },
    },
    messages: [
      { role: 'system' as const, content: truncateMessageContent(systemPrompt) },
      { role: 'user' as const, content: truncateMessageContent(userPrompt) },
    ],
  };
  
  // Check quota right before making the request (in case flag was set by parallel requests)
  if (isAiQuotaBlocked()) {
    return null;
  }

  const response = await fetchWithTimeout(
    OPENAI_COMPLETIONS_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'x-kwilt-ai-job': 'lightweight_helper',
      },
      body: JSON.stringify(body),
    },
    OPENAI_TIMEOUT_MS
  );

  if (!response.ok) {
    const errorText = await response.text();
    const error = parseOpenAiError(errorText);
    
    if (!markOpenAiQuotaExceeded('arcRubricJudge', response.status, errorText, apiKey)) {
      const isRateLimit = isOpenAiRateLimited(response.status, errorText);
      if (isRateLimit) {
        console.warn('OpenAI rate limit (arcRubricJudge) - this is temporary:', {
          message: error.message,
          type: error.type,
          code: error.code,
          status: response.status,
        });
      } else {
        console.warn('OpenAI error (arcRubricJudge):', {
          message: error.message,
          type: error.type,
          code: error.code,
          status: response.status,
          fullResponse: error.raw,
        });
      }
    }
    return null;
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    return null;
  }
  try {
    const parsed = JSON.parse(content);
    return parsed as ArcRubricJudgeResult;
  } catch {
    return null;
  }
}

type JudgeArcComparisonRubricParams = {
  responseSummary: string;
  ageBand?: string;
  candidates: Array<{
    paradigmId: string;
    paradigmName: string;
    arcs: Array<Pick<GeneratedArc, 'name' | 'narrative'>>;
  }>;
  judgeModelOverride?: string;
};

/**
 * Comparative AI judge for rubric scoring. Scores paradigms side-by-side to
 * encourage separation (avoid score compression) and returns a rank ordering.
 *
 * This is intentionally "one call per response" so full-suite runs are feasible.
 */
export async function judgeArcComparisonRubric(
  params: JudgeArcComparisonRubricParams
): Promise<ArcComparisonRubricJudgeResult | null> {
  // Judge functions are dev-only (Arc Testing), so returning null is acceptable
  if (isAiQuotaBlocked()) {
    return null;
  }
  const apiKey = resolveOpenAiApiKey();
  if (!apiKey) {
    return null;
  }

  const model: string = params.judgeModelOverride ?? 'gpt-4o-mini';
  const systemPrompt =
    'You are a strict comparative evaluator for Kwilt Identity Arcs. ' +
    'You will evaluate multiple paradigms side-by-side for the SAME user signals. ' +
    'Important: avoid score compression. Use the full 0–10 range when warranted. ' +
    'Ties are rare: if two are similar, separate them by at least 0.5 on the most relevant dimensions. ' +
    'Prefer grounded, concrete, non-generic language. Penalize cliché and corporate-speak. ' +
    'If ageBand indicates a teen, be stricter about readability and concreteness.';

  const candidateBlock = params.candidates
    .map((c) => {
      const arcLines = c.arcs
        .map((a, idx) => `  Arc ${idx}:\n    - name: ${a.name}\n    - narrative: ${a.narrative}`)
        .join('\n');
      return [`Paradigm: ${c.paradigmName} (id=${c.paradigmId})`, arcLines].join('\n');
    })
    .join('\n\n');

  const userPrompt = [
    'You will score EACH paradigm by selecting its BEST arc and rating it.',
    '',
    `Age band: ${params.ageBand ?? 'unknown'}`,
    '',
    'User signals summary:',
    params.responseSummary,
    '',
    'Candidate arcs by paradigm:',
    candidateBlock,
    '',
    'Rubric definitions (0–10 each):',
    '- identityCoherence: one clear identity spine; stable over years; not a trait salad.',
    '- groundedness: ordinary-life concrete language; minimal abstraction; no guru/cosmic/corporate tone.',
    '- distinctiveness: feels specific to this user; not interchangeable.',
    '- feltAccuracy: feels true to the user signals; user would say "that’s me / that’s what I mean" (not generic).',
    '- readingEase: easy to understand for this age band; minimal jargon; not overly complex sentences.',
    '- everydayConcreteness: you can picture it in daily life; tangible verbs; some context/scene.',
    '- clarity: precise wording; avoids vague terms; name is legible and identity-like.',
    '- constraintCompliance: name 2-5 words; narrative starts "You are becoming"; exactly 3 sentences; 35-65 words; one paragraph.',
    '- adoptionLikelihood: how likely a real user would tap "Yes, I’d love to become like this".',
    '- nonParroting: transforms inputs into identity language; does NOT copy the user’s dream or phrases verbatim.',
    '',
    'Instructions:',
    '- For each paradigm, choose bestArcIndex (0-based) among its arcs.',
    '- Provide overallRank across paradigms (1=best). No ties.',
    '- Notes: 2–6 short notes focusing on major deductions.',
    '- confidence: 0–1.',
    '',
    'Return JSON only.',
  ].join('\n');

  const body = {
    model,
    temperature: 0.1,
    max_tokens: 900,
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'arc_comparison_rubric_scores',
        schema: {
          type: 'object',
          properties: {
            results: {
              type: 'array',
              minItems: 1,
              items: {
                type: 'object',
                properties: {
                  paradigmId: { type: 'string', minLength: 1 },
                  paradigmName: { type: 'string', minLength: 1 },
                  bestArcIndex: { type: 'integer', minimum: 0, maximum: 10 },
                  identityCoherence: { type: 'number', minimum: 0, maximum: 10 },
                  groundedness: { type: 'number', minimum: 0, maximum: 10 },
                  distinctiveness: { type: 'number', minimum: 0, maximum: 10 },
                  feltAccuracy: { type: 'number', minimum: 0, maximum: 10 },
                  readingEase: { type: 'number', minimum: 0, maximum: 10 },
                  everydayConcreteness: { type: 'number', minimum: 0, maximum: 10 },
                  clarity: { type: 'number', minimum: 0, maximum: 10 },
                  constraintCompliance: { type: 'number', minimum: 0, maximum: 10 },
                  adoptionLikelihood: { type: 'number', minimum: 0, maximum: 10 },
                  nonParroting: { type: 'number', minimum: 0, maximum: 10 },
                  overallRank: { type: 'integer', minimum: 1, maximum: 50 },
                  confidence: { type: 'number', minimum: 0, maximum: 1 },
                  notes: {
                    type: 'array',
                    items: { type: 'string' },
                    minItems: 0,
                    maxItems: 8,
                  },
                },
                required: [
                  'paradigmId',
                  'paradigmName',
                  'bestArcIndex',
                  'identityCoherence',
                  'groundedness',
                  'distinctiveness',
                  'feltAccuracy',
                  'readingEase',
                  'everydayConcreteness',
                  'clarity',
                  'constraintCompliance',
                  'adoptionLikelihood',
                  'nonParroting',
                  'overallRank',
                  'confidence',
                  'notes',
                ],
                additionalProperties: false,
              },
            },
          },
          required: ['results'],
          additionalProperties: false,
        },
      },
    },
    messages: [
      { role: 'system' as const, content: truncateMessageContent(systemPrompt) },
      { role: 'user' as const, content: truncateMessageContent(userPrompt) },
    ],
  };
  
  // Check quota right before making the request (in case flag was set by parallel requests)
  if (isAiQuotaBlocked()) {
    return null;
  }

  const response = await fetchWithTimeout(
    OPENAI_COMPLETIONS_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'x-kwilt-ai-job': 'lightweight_helper',
      },
      body: JSON.stringify(body),
    },
    OPENAI_TIMEOUT_MS
  );

  if (!response.ok) {
    const errorText = await response.text();
    const error = parseOpenAiError(errorText);
    
    if (!markOpenAiQuotaExceeded('arcComparisonJudge', response.status, errorText, apiKey)) {
      const isRateLimit = isOpenAiRateLimited(response.status, errorText);
      if (isRateLimit) {
        console.warn('OpenAI rate limit (arcComparisonJudge) - this is temporary:', {
          message: error.message,
          type: error.type,
          code: error.code,
          status: response.status,
        });
      } else {
        console.warn('OpenAI error (arcComparisonJudge):', {
          message: error.message,
          type: error.type,
          code: error.code,
          status: response.status,
          fullResponse: error.raw,
        });
      }
    }
    return null;
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    return null;
  }
  try {
    const parsed = JSON.parse(content);
    return parsed as ArcComparisonRubricJudgeResult;
  } catch {
    return null;
  }
}

export async function generateArcHeroImage(
  params: GenerateArcHeroImageParams
): Promise<string> {
  const apiKey = resolveOpenAiApiKey();
  devLog('heroImage:init', {
    arcName: params.arcName,
    narrativePreview: previewText(params.arcNarrative),
  });
  devLog('heroImage:apiKey', describeKey(apiKey));

  if (!apiKey) {
    devLog('heroImage:fallback-no-key', { reason: 'missing_api_key' });
    throw new Error('Arc image generation is unavailable.');
  }

  try {
    const url = await requestOpenAiArcHeroImage(params, apiKey);
    devLog('heroImage:success', { urlPreview: previewText(url) });
    return url;
  } catch (err) {
    console.warn('OpenAI hero image request failed.', err);
    logNetworkErrorDetails('images', err);
    devLog('heroImage:error', {
      message: err instanceof Error ? err.message : String(err),
      name: err instanceof Error ? err.name : undefined,
    });
    throw new Error('Arc image generation is unavailable.');
  }
}

export type ArcBannerVibeQueryInput = {
  objectKind?: VisualSearchObjectKind;
  arcName: string;
  arcNarrative?: string;
  goalTitles?: string[];
};

/**
 * Generate a short, "vibe"-based image-library search query for an Arc.
 * Uses a cheap/fast chat model and returns a compact phrase (2–5 words).
 */
export async function generateArcBannerVibeQuery(
  input: ArcBannerVibeQueryInput
): Promise<string | null> {
  const apiKey = resolveOpenAiApiKey();
  const objectKind = input.objectKind ?? 'arc';
  const arcName = input.arcName?.trim() ?? '';
  const narrative = input.arcNarrative ? richTextToPlainText(input.arcNarrative).trim() : '';
  const goalTitles = (input.goalTitles ?? []).map((g) => g.trim()).filter(Boolean).slice(0, 8);

  const buildLocalFallbackQuery = (): string | null => {
    return buildVisualSearchFallbackQuery({
      objectKind,
      name: arcName,
      description: narrative,
      relatedTitles: goalTitles,
    });
  };

  devLog('bannerVibe:init', {
    arcName,
    objectKind,
    narrativePreview: previewText(narrative),
    goalCount: goalTitles.length,
    apiKey: describeKey(apiKey),
  });

  // If quota is already marked as exceeded, do not keep spamming the proxy; just return a
  // local fallback query so the rest of the UX can proceed (Unsplash + curated fallback).
  if (isAiQuotaBlocked()) {
    return buildLocalFallbackQuery();
  }

  if (!apiKey) {
    return null;
  }

  const model: LlmModel = 'gpt-4o-mini';
  const systemPrompt =
    'You generate short search queries for a photo library. ' +
    'Return a single line containing ONLY the concrete subject or visual metaphor (2–4 words). ' +
    'No quotes. No hashtags. No punctuation. No emojis. ' +
    'Favor concrete subjects over abstract self-improvement words. ' +
    'For Arcs, choose metaphorical identity-level subjects. ' +
    'For Goals, choose outcome-context subjects. ' +
    'For To-dos, choose concrete nouns: places, tools, materials, documents, food, or objects. ' +
    'Good subjects: trail runner, mountain sunrise, creative studio, modern architecture, family table, workbench tools, tax documents. ' +
    'AVOID generic office scenes, people at desks, corporate imagery, or stock-photo workplace settings. ' +
    'Avoid words like growth, journey, progress, identity, business, work, productivity, and mindset unless paired with a visible subject.';

  const userPrompt = `
Object kind: ${objectKind}
Name: ${arcName || '(missing)'}
Description/context: ${narrative || '(none)'}
Related titles/tags: ${goalTitles.length > 0 ? goalTitles.join(' | ') : '(none)'}

Return one photo-library subject phrase that matches the visual role of this ${objectKind}.
`;

  const body = {
    model,
    temperature: 0.8,
    max_tokens: 24,
    messages: [
      { role: 'system' as const, content: truncateMessageContent(systemPrompt) },
      { role: 'user' as const, content: truncateMessageContent(userPrompt) },
    ],
  };

  const requestStartedAt = Date.now();
  const response = await fetchWithTimeout(
    OPENAI_COMPLETIONS_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'x-kwilt-ai-job': 'arc_image_query',
      },
      body: JSON.stringify(body),
    },
    OPENAI_TIMEOUT_MS
  );

  devLog('bannerVibe:response', {
    status: response.status,
    ok: response.ok,
    durationMs: Date.now() - requestStartedAt,
  });

  if (!response.ok) {
    const errorText = await response.text();
    const error = parseOpenAiError(errorText);
    devLog('bannerVibe:response:error', {
      message: error.message,
      type: error.type,
      code: error.code,
      status: response.status,
      fullResponse: error.raw,
    });
    // If quota exceeded, mark it so subsequent calls stop spamming, then fall back locally.
    if (markOpenAiQuotaExceeded('bannerVibe', response.status, errorText, apiKey)) {
      return buildLocalFallbackQuery();
    }
    return null;
  }

  const data = await response.json();
  const content = (data?.choices?.[0]?.message?.content as string | undefined) ?? '';
  const firstLine = content.split('\n')[0]?.trim() ?? '';
  const cleaned = firstLine
    .replace(/^["'`]+/, '')
    .replace(/["'`]+$/, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return null;
  }

  return buildVisualSearchQuery(
    {
      objectKind,
      name: arcName,
      description: narrative,
      relatedTitles: goalTitles,
    },
    cleaned
  );
}

async function requestOpenAiArcs(
  params: GenerateArcParams,
  apiKey: string,
  meta?: { attempt?: number; repairHint?: string; modelOverride?: string }
): Promise<GeneratedArc[]> {
  // Allow dev tooling to override the model for head-to-head comparisons.
  const model = meta?.modelOverride ?? resolveChatModel();
  const idealExamples = formatIdealArcExamplesForPrompt(4);
  const baseSystemPrompt = [
    'You are an identity-development coach inside the Kwilt app.',
    'You help users generate a long-term identity direction called an Arc.',
    '',
    'An Arc is:',
    '- a slow-changing identity arena where the user wants to grow,',
    '- a direction for who they want to become,',
    '- not a task list, not a project, not a personality label, and not corporate-speak.',
    '',
    // Hybrid paradigm: optimize specifically for felt accuracy + readability + everyday concreteness.
    // We keep this in a shared helper so FTUE + Arc Creation stay aligned.
    buildHybridArcGuidelinesBlock(),
    '',
    'Each Arc must include: name, narrative, status (default "active"), and suggestedForces (1–4 short strings).',
    'suggestedForces must be short, concrete phrases (not abstract virtues-only lists).',
    'Always respond with JSON matching the provided schema. Do not include any extra keys.',
    '',
    idealExamples
      ? [
          'STYLE EXAMPLES (follow the feel; do not copy):',
          idealExamples,
        ].join('\n')
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const userProfileSummary = buildUserProfileSummary();
  const systemPrompt = userProfileSummary
    ? `${baseSystemPrompt} Here is relevant context about the user: ${userProfileSummary}`
    : baseSystemPrompt;

  const userPromptLines: string[] = [
    `User hunger for growth: ${params.prompt}`,
    `Time horizon: ${params.timeHorizon ?? 'not specified'}`,
    `Additional context / non-negotiables: ${params.additionalContext ?? 'none provided'}`,
    '',
    // Hybrid reminder: to get "felt accuracy" without extra questions in production,
    // we ask the model to infer an "admired qualities" cluster from the signals
    // and use it to sharpen the Arc voice—without name-dropping role models.
    'Before writing, silently infer 2–3 admired qualities this person seems drawn to.',
    'Use them to make the arcs feel specific and true-to-inputs (but do not list those qualities explicitly unless the user did).',
    'Then choose ONE resonance anchor and ONE growth tension. Use those to make each Arc feel specific instead of trying to summarize every input.',
    'If a concrete dream is present, name it concretely at least once. Do not replace it with "that dream" or "bring that dream to life".',
    'In the final scene sentence, show the identity through a real place + a real behavior, not a virtue label.',
    '',
    'Return 2–3 Arc suggestions that feel genuinely different (not synonyms).',
    'Status should default to "active".',
  ];
  if (meta?.attempt && meta.attempt > 1) {
    userPromptLines.push('', `Repair note: ${meta.repairHint ?? 'Previous output had constraint violations.'}`);
  }
  const userPrompt = userPromptLines.join('\n');

  const body = {
    model,
    temperature: meta?.attempt && meta.attempt > 1 ? 0.2 : 0.3,
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'arc_suggestions',
        schema: {
          type: 'object',
          properties: {
            arcs: {
              type: 'array',
              minItems: 1,
              maxItems: 3,
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string', minLength: 1, maxLength: 42 },
                  narrative: { type: 'string', minLength: 20, maxLength: 800 },
                  status: { type: 'string', enum: ['active', 'paused', 'archived'] },
                  suggestedForces: {
                    type: 'array',
                    items: { type: 'string' },
                    minItems: 1,
                    maxItems: 4,
                  },
                },
                required: ['name', 'narrative', 'status', 'suggestedForces'],
                additionalProperties: false,
              },
            },
          },
          required: ['arcs'],
          additionalProperties: false,
        },
      },
    },
    messages: [
      { role: 'system' as const, content: truncateMessageContent(systemPrompt) },
      { role: 'user' as const, content: truncateMessageContent(userPrompt) },
    ],
  };
  devLog('arcs:request:prepared', {
    model: body.model,
    temperature: body.temperature,
    promptPreview: previewText(userPrompt),
  });
  
  // Check quota right before making the request (in case flag was set by parallel requests)
  if (isAiQuotaBlocked()) {
    throw new Error('OpenAI quota exceeded');
  }
  
  const requestStartedAt = Date.now();

  const response = await fetchWithTimeout(
    OPENAI_COMPLETIONS_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'x-kwilt-ai-job': 'arc_generation',
      },
      body: JSON.stringify(body),
    },
    OPENAI_CHAT_TIMEOUT_MS
  );
  const responseRequestId =
    typeof response.headers?.get === 'function'
      ? response.headers.get('x-request-id')
      : undefined;
  devLog('arcs:response:ok', {
    status: response.status,
    ok: response.ok,
    durationMs: Date.now() - requestStartedAt,
    requestId: responseRequestId ?? undefined,
  });

  if (!response.ok) {
    const errorText = await response.text();
    const error = parseOpenAiError(errorText);
    
    if (markOpenAiQuotaExceeded('arcs', response.status, errorText, apiKey)) {
      throw new Error(`OpenAI quota exceeded: ${error.message}`);
    }
    
    // Log full error details for debugging
    const isRateLimit = isOpenAiRateLimited(response.status, errorText);
    if (isRateLimit) {
      console.warn('OpenAI rate limit (arcs) - this is temporary, consider retrying:', {
        message: error.message,
        type: error.type,
        code: error.code,
        status: response.status,
      });
    } else {
      console.warn('OpenAI error (arcs):', {
        message: error.message,
        type: error.type,
        code: error.code,
        status: response.status,
        fullResponse: error.raw,
      });
    }
    
    devLog('arcs:response:error', {
      status: response.status,
      statusText: response.statusText,
      errorMessage: error.message,
      errorType: error.type,
      errorCode: error.code,
      fullResponse: error.raw,
    });
    throw new Error(`Unable to generate arcs: ${error.message}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;

  if (!content) {
    throw new Error('OpenAI response malformed');
  }

  const parsed = JSON.parse(content);
  devLog('arcs:parsed', { arcsReturned: parsed.arcs?.length ?? 0 });
  const arcs = parsed?.arcs;
  if (!Array.isArray(arcs)) {
    throw new Error('OpenAI response schema mismatch');
  }
  return arcs as GeneratedArc[];
}

async function requestOpenAiArcHeroImage(
  params: GenerateArcHeroImageParams,
  apiKey: string
): Promise<string> {
  const userProfileSummary = buildUserProfileSummary();
  const visualGuidanceParts: string[] = [];

  if (userProfileSummary) {
    visualGuidanceParts.push(`User profile hints: ${userProfileSummary}`);
  }

  visualGuidanceParts.push(
    'The image should be a tasteful, text-free hero image that could sit behind a title.',
    'Avoid faces or identifiable people; lean toward environments, objects, or abstractions that fit the arc.',
    'Keep the palette calm and readable behind dark text.'
  );

  const prompt = [
    `Arc name: ${params.arcName}`,
    `Narrative: ${params.arcNarrative ? richTextToPlainText(params.arcNarrative) : 'not provided'}`,
    '',
    visualGuidanceParts.join(' '),
  ].join('\n');

  const body = {
    model: 'gpt-image-1',
    prompt,
    n: 1,
    size: '1024x768',
    style: 'natural',
  };

  devLog('heroImage:request:prepared', {
    model: body.model,
    size: body.size,
    promptPreview: previewText(prompt),
  });
  
  // Check quota right before making the request (in case flag was set by parallel requests)
  if (isAiQuotaBlocked()) {
    throw new Error('OpenAI quota exceeded');
  }

  const requestStartedAt = Date.now();

  const response = await fetchWithTimeout(OPENAI_IMAGES_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  devLog('heroImage:response:ok', {
    status: response.status,
    ok: response.ok,
    durationMs: Date.now() - requestStartedAt,
  });

  if (!response.ok) {
    const errorText = await response.text();
    const error = parseOpenAiError(errorText);
    
    console.error('OpenAI hero image error:', {
      message: error.message,
      type: error.type,
      code: error.code,
      status: response.status,
      fullResponse: error.raw,
    });
    
    devLog('heroImage:response:error', {
      status: response.status,
      statusText: response.statusText,
      errorMessage: error.message,
      errorType: error.type,
      errorCode: error.code,
      fullResponse: error.raw,
    });
    throw new Error(`Unable to generate hero image: ${error.message}`);
  }

  const data = await response.json();
  const url = data?.data?.[0]?.url;

  if (!url || typeof url !== 'string') {
    throw new Error('OpenAI hero image response malformed');
  }

  return url;
}

/**
 * Generic Kwilt Coach chat endpoint backed by OpenAI's Chat Completions API.
 * This powers the free-form Kwilt Coach conversation in the bottom sheet.
 */
export async function sendCoachChat(
  messages: CoachChatTurn[],
  options?: CoachChatOptions
): Promise<string> {
  if (isAiQuotaBlocked()) {
    // If this came from the Kwilt AI proxy (per-day quota), treat it as a user-facing limit,
    // not a billing outage.
    if (KWILT_PROXY_QUOTA_RETRY_AT) {
      const isPro = useEntitlementsStore.getState().isPro;
      if (isPro) {
        throw new Error('AI is temporarily unavailable. Please try again later.');
      }
      openPaywallInterstitial({
        reason: 'ai_quota_exceeded',
        source: options?.paywallSource ?? 'unknown',
      });
      throw new KwiltAiQuotaExceededError({
        message: `You've hit your AI limit. Try again later or upgrade to Pro.`,
        retryAt: KWILT_PROXY_QUOTA_RETRY_AT ?? undefined,
      });
    }
    // In production, quota issues should fail loudly
    if (isProductionEnvironment()) {
      throw new Error(
        'OpenAI API quota exceeded. Please check billing and quota limits. ' +
          'This is a critical production issue that requires immediate attention.'
      );
    }
    // In dev, avoid returning mock proposal payloads for goal/arc creation flows.
    // These can look like "real" drafts and cause confusing UX (e.g. mock goal cards).
    if (options?.mode === 'goalCreation' || options?.mode === 'arcCreation') {
      const isPro = useEntitlementsStore.getState().isPro;
      if (isPro) {
        throw new Error('AI is temporarily unavailable. Please try again later.');
      }
      openPaywallInterstitial({
        reason: 'ai_quota_exceeded',
        source: options?.paywallSource ?? 'unknown',
      });
      throw new KwiltAiQuotaExceededError({ message: 'AI credits exhausted' });
    }
    // For other modes, fall back to a mock reply so product flows can still be exercised.
    return buildDevMockCoachChatReply(messages, options);
  }
  
  const apiKey = resolveOpenAiApiKey();
  devLog('coachChat:init', {
    messageCount: messages.length,
    lastUserPreview: previewText(
      [...messages].reverse().find((m) => m.role === 'user')?.content,
    ),
  });
  devLog('coachChat:apiKey', describeKey(apiKey));

  if (!apiKey) {
    console.warn('AI proxy not configured – unable to call coach chat.');
    throw new Error('AI proxy not configured');
  }

  // Enforce Kwilt's generative credit gate at the shared service layer so
  // any UI path that calls sendCoachChat cannot bypass paywall restrictions.
  //
  // Exception: first-time onboarding is "shielded" so the user can complete setup
  // and still exit onboarding with their full monthly allowance available.
  if (shouldConsumeCoachChatCredit(options)) {
    // Note: We intentionally consume at the start to match existing patterns
    // elsewhere in the app (credits are treated as "attempts").
    const tier: 'free' | 'pro' = useEntitlementsStore.getState().isPro ? 'pro' : 'free';
    const consumed = useAppStore.getState().tryConsumeGenerativeCredit({ tier });
    if (!consumed.ok) {
      openPaywallInterstitial({
        reason: 'generative_quota_exceeded',
        source: options?.paywallSource ?? 'unknown',
      });
      throw new Error('Generative credits exhausted');
    }
  }

  const communicationPreferences = useAppStore.getState().userProfile?.communication;
  const userProfileSummary = options?.includeUserProfileContext === false
    ? undefined
    : buildUserProfileSummary();
  const systemPrompt = buildKwiltChatSystemPrompt({
    tone: communicationPreferences?.tone,
    detailLevel: communicationPreferences?.detailLevel,
    emojiAllowed: communicationPreferences?.emojiAllowed,
    userProfileSummary,
  });

  const summarizeConversationChunk = async (params: {
    existingSummary?: string;
    newTurns: CoachChatTurn[];
  }): Promise<{ summary: string; title: string | null }> => {
    const { existingSummary, newTurns } = params;
    const transcript = newTurns
      .map((t) => {
        const roleLabel =
          t.role === 'user' ? 'User' : t.role === 'assistant' ? 'Assistant' : 'System';
        return `${roleLabel}: ${t.content}`;
      })
      .join('\n');

    const summarySystemPrompt =
      'You maintain a compact, durable "memory summary" for an ongoing coaching conversation.\n' +
      '- Focus on stable user facts, preferences, constraints, goals, decisions, and commitments.\n' +
      '- Avoid speculation; never infer health, political affiliation, religion, or other sensitive traits.\n' +
      '- Do not quote the transcript verbatim; rewrite in your own words.\n' +
      '- Output ONLY the updated memory summary as 8–16 short bullet points.\n' +
      '- Keep it under 1200 characters.';

    const summaryUserContent = [
      existingSummary?.trim()
        ? `Existing memory summary:\n${existingSummary.trim()}`
        : 'Existing memory summary: (none)',
      'New conversation turns to incorporate:',
      transcript,
    ].join('\n\n');

    const metadataMessages = options?.conversationTitlePolicy?.refreshFromSummary
      ? buildCompressionMetadataMessages({ existingSummary, newTurns })
      : null;
    const summaryBody: Record<string, unknown> = {
      model: resolveChatModel(),
      temperature: 0.2,
      messages: (metadataMessages ?? [
        { role: 'system' as const, content: summarySystemPrompt },
        { role: 'user' as const, content: summaryUserContent },
      ]).map((message) => ({
        ...message,
        content: truncateMessageContent(message.content),
      })),
    };
    if (metadataMessages) summaryBody.response_format = COMPRESSION_METADATA_RESPONSE_FORMAT;

    const kwiltProxyHeaders: Record<string, string> = {};
    if (options?.mode) {
      kwiltProxyHeaders['x-kwilt-chat-mode'] = options.mode;
    }
    if (options?.workflowStepId) {
      kwiltProxyHeaders['x-kwilt-workflow-step-id'] = options.workflowStepId;
    }
    kwiltProxyHeaders['x-kwilt-ai-job'] = 'conversation_summary';

    const summaryResponse = await fetchWithTimeout(
      OPENAI_COMPLETIONS_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          ...kwiltProxyHeaders,
        },
        body: JSON.stringify(summaryBody),
      },
      OPENAI_TIMEOUT_MS
    );

    if (!summaryResponse.ok) {
      const errorText = await summaryResponse.text();
      markOpenAiQuotaExceeded('coachChat:summary', summaryResponse.status, errorText, apiKey);
      throw new Error('Unable to summarize conversation');
    }

    const summaryData = await summaryResponse.json();
    const summaryContent: string | undefined = summaryData?.choices?.[0]?.message?.content;
    if (metadataMessages) {
      const metadata = parseCompressionMetadataResponse(summaryContent ?? '');
      if (!metadata) throw new Error('Invalid conversation metadata');
      return metadata;
    }
    const cleaned = (summaryContent ?? '').trim();
    if (!cleaned) throw new Error('Empty summary');
    return { summary: cleaned, title: null };
  };

  const suggestOpeningConversationTitle = async (
    completedTurns: CoachChatTurn[],
  ): Promise<string | null> => {
    return resolveOpeningThreadTitle({
      generateLocal: options?.conversationTitlePolicy?.generateOpeningTitle
        ? () => options.conversationTitlePolicy!.generateOpeningTitle!(completedTurns)
        : undefined,
      generateCloud: async () => {
        const titleResponse = await fetchWithTimeout(
          OPENAI_COMPLETIONS_URL,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
              'x-kwilt-ai-job': 'thread_title',
            },
            body: JSON.stringify({
              model: resolveChatModel(),
              temperature: 0.2,
              messages: buildOpeningTitleMessages(completedTurns).map((message) => ({
                ...message,
                content: truncateMessageContent(message.content),
              })),
              response_format: OPENING_THREAD_TITLE_RESPONSE_FORMAT,
            }),
          },
          OPENAI_TIMEOUT_MS,
        );
        if (!titleResponse.ok) throw new Error('Unable to name conversation');
        const titleData = await titleResponse.json();
        const content: string | undefined = titleData?.choices?.[0]?.message?.content;
        return parseOpeningTitleResponse(content ?? '');
      },
    });
  };

  const summaryRecord = await loadCoachConversationSummaryRecord(options);

  const { openAiMessages: historyMessages } = buildCoachChatContext({
    mode: options?.mode,
    launchContextSummary: options?.launchContextSummary,
    conversationSummary: summaryRecord?.summary,
    workflowInstance: undefined,
    history: messages,
    recentTurnsMax: 16,
  });

  const openAiMessages = [
    { role: 'system' as const, content: truncateMessageContent(systemPrompt) },
    ...historyMessages.map((m) => ({
      ...m,
      content: truncateMessageContent(m.content),
    })),
  ];
  if (options?.webSearch) {
    if (options.responseFormat || (options.runtimeTools?.length ?? 0) > 0) {
      throw new Error('Web search cannot be combined with runtime tools or structured output.');
    }
    const response = await fetchWithTimeout(
      OPENAI_RESPONSES_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'x-kwilt-ai-job': 'current_information',
        },
        body: JSON.stringify(buildCurrentInformationRequest({
          model: resolveChatModel(),
          systemPrompt,
          messages: historyMessages.filter((message) => message.role !== 'system'),
        })),
        signal: options.signal,
      },
      OPENAI_CHAT_TIMEOUT_MS,
    );
    if (!response.ok) {
      const errorText = await response.text();
      const error = parseOpenAiError(errorText);
      markOpenAiQuotaExceeded('coachChat web search', response.status, errorText, apiKey);
      throw new Error(`Unable to verify current sources: ${error.message}`);
    }
    const parsed = parseCurrentInformationResponse(await response.json());
    if (!parsed) {
      throw new Error('Current-information response did not include inspectable citations.');
    }
    void appendDevCoachChatHistory({
      timestamp: new Date().toISOString(),
      mode: options.mode,
      workflowDefinitionId: options.workflowDefinitionId,
      workflowInstanceId: options.workflowInstanceId,
      workflowStepId: options.workflowStepId,
      launchContextSummary: options.launchContextSummary,
      messages: [...messages, { role: 'assistant', content: parsed.visibleBody }],
    });
    return parsed.visibleBody;
  }
  const runtimeTools = options?.runtimeTools ?? [];
  if (runtimeTools.length > 0 && options?.responseFormat) {
    throw new Error('Runtime tools and structured response format cannot be combined.');
  }
  const tools = runtimeTools.length > 0
    ? toOpenAiRuntimeTools(runtimeTools)
    : buildCoachToolsForMode(options?.mode);
  const streamPlainText = Boolean(
    options?.onTextUpdate &&
    !options.responseFormat &&
    !options.webSearch &&
    (!tools || tools.length === 0),
  );

  const model = resolveChatModel();

  // Lower temperature for Arc generation to ensure more consistent, higher-quality output
  const lowVarianceModes: ChatMode[] = ['arcCreation', 'firstTimeOnboarding', 'goalCreation'];
  const temperature = lowVarianceModes.includes(options?.mode as ChatMode) ? 0.35 : 0.55;

  const body: Record<string, unknown> = {
    model,
    temperature,
    messages: openAiMessages,
  };
  if (streamPlainText) {
    body.stream = true;
    body.stream_options = { include_usage: true };
  }

  const maxOutputTokens = resolveCoachChatMaxOutputTokens(options?.maxOutputTokens);
  if (maxOutputTokens !== undefined) {
    body.max_tokens = maxOutputTokens;
  }

  if (options?.responseFormat) {
    body.response_format = options.responseFormat;
  }

  if (tools && tools.length > 0) {
    body.tools = tools;
    body.tool_choice = resolveRuntimeToolChoice(options?.runtimeToolChoice);
  }

  devLog('coachChat:request:prepared', {
    model: body.model,
    temperature: body.temperature,
    totalMessages: openAiMessages.length,
  });
  const requestStartedAt = Date.now();

  const kwiltProxyHeaders: Record<string, string> = {};
  if (options?.mode) {
    kwiltProxyHeaders['x-kwilt-chat-mode'] = options.mode;
  }
  if (options?.workflowStepId) {
    kwiltProxyHeaders['x-kwilt-workflow-step-id'] = options.workflowStepId;
  }
  kwiltProxyHeaders['x-kwilt-ai-job'] = getCoachAiJob(options);

  let response: Response;
  try {
    response = await fetchWithTimeout(
      OPENAI_COMPLETIONS_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          ...kwiltProxyHeaders,
        },
        body: JSON.stringify(body),
        signal: options?.signal,
      },
      OPENAI_CHAT_TIMEOUT_MS,
      streamPlainText,
    );
  } catch (err) {
    logNetworkErrorDetails('coachChat', err);
    throw err;
  }

  const responseRequestId =
    typeof response.headers?.get === 'function'
      ? response.headers.get('x-request-id')
      : undefined;

  devLog('coachChat:response:ok', {
    status: response.status,
    ok: response.ok,
    durationMs: Date.now() - requestStartedAt,
    requestId: responseRequestId ?? undefined,
  });

  if (!response.ok) {
    const errorText = await response.text();
    const error = parseOpenAiError(errorText);
    
    if (markOpenAiQuotaExceeded('coachChat', response.status, errorText, apiKey)) {
      // In development, degrade gracefully to mock replies so the app can still be exercised
      // even when the proxy or account quota is exhausted.
      //
      // Exception: for goal/arc creation flows, mock replies often include proposal JSON which
      // renders as actionable cards. Prefer routing into the upgrade interstitial instead.
      if (!isProductionEnvironment()) {
        if (options?.mode === 'goalCreation' || options?.mode === 'arcCreation') {
          const isPro = useEntitlementsStore.getState().isPro;
          if (isPro) {
            throw new Error('AI is temporarily unavailable. Please try again later.');
          }
          openPaywallInterstitial({
            reason: 'ai_quota_exceeded',
            source: options?.paywallSource ?? 'unknown',
          });
          throw new KwiltAiQuotaExceededError({ message: 'AI credits exhausted' });
        }
        return buildDevMockCoachChatReply(messages, options);
      }
      throw new Error(`OpenAI quota exceeded: ${error.message}`);
    }
    
    const isRateLimit = isOpenAiRateLimited(response.status, errorText);
    if (isRateLimit) {
      console.warn('OpenAI rate limit (coachChat) - this is temporary, consider retrying:', {
        message: error.message,
        type: error.type,
        code: error.code,
        status: response.status,
      });
    } else {
      console.warn('OpenAI error (coachChat):', {
        message: error.message,
        type: error.type,
        code: error.code,
        status: response.status,
        fullResponse: error.raw,
      });
    }
    
    devLog('coachChat:response:error', {
      status: response.status,
      statusText: response.statusText,
      errorMessage: error.message,
      errorType: error.type,
      errorCode: error.code,
      fullResponse: error.raw,
    });
    throw new Error(`Unable to reach Kwilt Coach: ${error.message}`);
  }

  const scheduleConversationSummaryMaintenance = () => {
    void (async () => {
      try {
        const recentTurnsMax = 16;
        const nonSystemTurns = messages.filter((m) => m.role !== 'system');
        const eligibleTurns = nonSystemTurns.slice(
          0,
          Math.max(0, nonSystemTurns.length - recentTurnsMax)
        );

        // Only update if there's meaningfully new eligible content.
        const prevEligibleCount = summaryRecord?.summarizedEligibleCount ?? 0;
        const newEligibleTurns = eligibleTurns.slice(Math.max(0, prevEligibleCount));
        if (newEligibleTurns.length < 6) return;

        const updatedMetadata = await summarizeConversationChunk({
          existingSummary: summaryRecord?.summary,
          newTurns: newEligibleTurns,
        });

        await saveCoachConversationSummaryRecord(
          {
            version: 1,
            updatedAt: new Date().toISOString(),
            summary: updatedMetadata.summary,
            summarizedEligibleCount: eligibleTurns.length,
          },
          options
        );
        if (updatedMetadata.title) {
          await options?.conversationTitlePolicy?.onSuggestedTitle(updatedMetadata.title, 'summary');
        }
      } catch {
        // Ignore summary failures; they should never break chat.
      }
    })();
  };

  const scheduleOpeningTitleMaintenance = (assistantContent: string) => {
    if (!options?.conversationTitlePolicy?.suggestFromOpening) return;
    void (async () => {
      try {
        const title = await suggestOpeningConversationTitle([
          ...messages.filter((message) => message.role !== 'system'),
          { role: 'assistant', content: assistantContent },
        ]);
        if (title) await options.conversationTitlePolicy?.onSuggestedTitle(title, 'opening');
      } catch {
        // Ignore title failures; they should never break chat.
      }
    })();
  };

  if (streamPlainText && options?.onTextUpdate) {
    const content = await readChatCompletionStream(response, options.onTextUpdate);
    devLog('coachChat:parsed', { contentPreview: previewText(content) });
    void appendDevCoachChatHistory({
      timestamp: new Date().toISOString(),
      mode: options.mode,
      workflowDefinitionId: options.workflowDefinitionId,
      workflowInstanceId: options.workflowInstanceId,
      workflowStepId: options.workflowStepId,
      launchContextSummary: options.launchContextSummary,
      messages: [...messages, { role: 'assistant', content }],
    });
    scheduleConversationSummaryMaintenance();
    scheduleOpeningTitleMaintenance(content);
    return content;
  }

  const data = await response.json();
  const firstChoice = data.choices?.[0]?.message as OpenAiToolMessage | undefined;
  if (!firstChoice) {
    throw new Error('OpenAI coach chat response malformed');
  }

  // If the model did not request any tools, return the content as before.
  if (!firstChoice.tool_calls || firstChoice.tool_calls.length === 0) {
    const content = firstChoice.content;
    if (!content) {
      throw new Error('OpenAI coach chat response missing content');
    }
    devLog('coachChat:parsed', { contentPreview: previewText(content) });

    // In development builds, persist a snapshot of this turn so it can be
    // inspected from the DevTools screen. For non-tool calls we log the
    // direct assistant content here before returning.
    void appendDevCoachChatHistory({
      timestamp: new Date().toISOString(),
      mode: options?.mode,
      workflowDefinitionId: options?.workflowDefinitionId,
      workflowInstanceId: options?.workflowInstanceId,
      workflowStepId: options?.workflowStepId,
      launchContextSummary: options?.launchContextSummary,
      messages: [
        ...messages,
        {
          role: 'assistant',
          content: String(content),
        },
      ],
    });

    scheduleConversationSummaryMaintenance();
    scheduleOpeningTitleMaintenance(String(content));
    return content as string;
  }

  if (runtimeTools.length > 0) {
    const initialToolCalls = parseRuntimeToolCalls(firstChoice.tool_calls, runtimeTools);
    if (!initialToolCalls) throw new Error('OpenAI runtime tool calls were malformed.');
    const loopResult = await runCoachRuntimeToolLoop({
      tools: runtimeTools,
      initialMessages: openAiMessages.map((message) => ({
        role: message.role,
        content: message.content,
      })) as AgentLoopMessage[],
      initialStep: { content: firstChoice.content ?? null, toolCalls: initialToolCalls },
      signal: options?.signal,
      maxRounds: options?.runtimeMaxRounds ?? 4,
      maxToolCalls: options?.runtimeMaxToolCalls ?? 12,
      continueModel: async (loopMessages) => {
        const runtimeResponse = await fetchWithTimeout(
          OPENAI_COMPLETIONS_URL,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
              ...kwiltProxyHeaders,
            },
            body: JSON.stringify({
              model,
              temperature,
              messages: toOpenAiLoopMessages(loopMessages),
              tools,
              tool_choice: 'auto',
            }),
            signal: options?.signal,
          },
          OPENAI_CHAT_TIMEOUT_MS,
        );
        return parseOpenAiRuntimeStepResponse(runtimeResponse, runtimeTools, (status, errorText) => {
          const error = parseOpenAiError(errorText);
          markOpenAiQuotaExceeded('coachChat runtime tool loop', status, errorText, apiKey);
          return new Error(`Unable to continue Kwilt tool run: ${error.message}`);
        });
      },
      executeTool: options?.executeRuntimeTool ?? (async () => ({
        status: 'unavailable',
        reason: 'No runtime provider is registered for this tool.',
        retryable: false,
      })),
    });
    if (loopResult.status === 'stopped') {
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    }
    if (loopResult.status !== 'completed') {
      throw new Error(`Kwilt tool run did not complete: ${loopResult.errorCode}`);
    }
    options?.onRuntimeToolLoopComplete?.(loopResult);
    const finalContent = loopResult.content;
    void appendDevCoachChatHistory({
      timestamp: new Date().toISOString(),
      mode: options?.mode,
      workflowDefinitionId: options?.workflowDefinitionId,
      workflowInstanceId: options?.workflowInstanceId,
      workflowStepId: options?.workflowStepId,
      launchContextSummary: options?.launchContextSummary,
      messages: [...messages, { role: 'assistant', content: finalContent }],
    });
    scheduleConversationSummaryMaintenance();
    scheduleOpeningTitleMaintenance(finalContent);
    return finalContent;
  }

  // Execute requested tools locally, then send a follow-up request so the model
  // can incorporate tool results into a final assistant message.
  const toolCalls = firstChoice.tool_calls as CoachToolCall[];
  devLog('coachChat:tool-calls', {
    count: toolCalls.length,
    names: toolCalls.map((t) => t.function.name),
  });

  const toolMessages = await Promise.all(
    toolCalls.map(async (toolCall) => {
      const result = await runCoachTool(toolCall);
      return {
        role: 'tool' as const,
        tool_call_id: toolCall.id,
        name: toolCall.function.name,
        content: JSON.stringify(result),
      };
    })
  );

  const followupBody: Record<string, unknown> = {
    model,
    temperature: 0.55,
    messages: [
      ...openAiMessages,
      {
        role: 'assistant',
        tool_calls: toolCalls,
      },
      ...toolMessages,
    ],
  };

  if (tools && tools.length > 0) {
    followupBody.tools = tools;
  }

  const followupStartedAt = Date.now();
  let followupResponse: Response;
  try {
    followupResponse = await fetchWithTimeout(
      OPENAI_COMPLETIONS_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          ...kwiltProxyHeaders,
        },
        body: JSON.stringify(followupBody),
      },
      OPENAI_CHAT_TIMEOUT_MS
    );
  } catch (err) {
    logNetworkErrorDetails('coachChat', err);
    throw err;
  }

  devLog('coachChat:followup:response', {
    status: followupResponse.status,
    ok: followupResponse.ok,
    durationMs: Date.now() - followupStartedAt,
  });

  if (!followupResponse.ok) {
    const errorText = await followupResponse.text();
    const error = parseOpenAiError(errorText);
    
    if (markOpenAiQuotaExceeded('coachChat followup', followupResponse.status, errorText, apiKey)) {
      throw new Error(`OpenAI quota exceeded: ${error.message}`);
    }
    
    const isRateLimit = isOpenAiRateLimited(followupResponse.status, errorText);
    if (isRateLimit) {
      console.warn('OpenAI rate limit (coachChat followup) - this is temporary:', {
        message: error.message,
        type: error.type,
        code: error.code,
        status: followupResponse.status,
      });
    } else {
      console.warn('OpenAI error (coachChat followup):', {
        message: error.message,
        type: error.type,
        code: error.code,
        status: followupResponse.status,
        fullResponse: error.raw,
      });
    }
    throw new Error(`Unable to reach Kwilt Coach (follow-up): ${error.message}`);
  }

  const followupData = await followupResponse.json();
  const finalContent = followupData.choices?.[0]?.message?.content;
  if (!finalContent) {
    throw new Error('OpenAI coach chat follow-up response malformed');
  }
  devLog('coachChat:parsed:final', { contentPreview: previewText(finalContent) });

  // In development builds, persist a snapshot of this turn so it can be
  // inspected from the DevTools screen.
  void appendDevCoachChatHistory({
    timestamp: new Date().toISOString(),
    mode: options?.mode,
    workflowDefinitionId: options?.workflowDefinitionId,
    workflowInstanceId: options?.workflowInstanceId,
    workflowStepId: options?.workflowStepId,
    launchContextSummary: options?.launchContextSummary,
    messages: [
      ...messages,
      {
        role: 'assistant',
        content: String(finalContent),
      },
    ],
  });

  scheduleConversationSummaryMaintenance();
  scheduleOpeningTitleMaintenance(String(finalContent));
  return finalContent as string;
}

export async function inspectUnifiedChatAttachments(
  attachments: readonly UnifiedChatAttachment[],
  signal?: AbortSignal,
): Promise<UnifiedChatAttachmentInspectionResult[]> {
  if (!useEntitlementsStore.getState().isPro) {
    openPaywallInterstitial({ reason: 'pro_ai_attachment_analysis', source: 'activity_detail_ai' });
    throw new Error('Kwilt Pro is required to inspect attachments.');
  }
  const apiKey = resolveOpenAiApiKey();
  if (!apiKey) throw new Error('AI proxy not configured');
  const response = await fetchWithTimeout(
    OPENAI_RESPONSES_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'x-kwilt-ai-job': 'unified_chat_attachment',
      },
      body: JSON.stringify(buildUnifiedChatAttachmentInspectionRequest(attachments)),
      signal,
    },
    OPENAI_CHAT_TIMEOUT_MS,
  );
  if (!response.ok) {
    const errorText = await response.text();
    const error = parseOpenAiError(errorText);
    markOpenAiQuotaExceeded('attachment inspection', response.status, errorText, apiKey);
    throw new Error(`Kwilt could not inspect that attachment: ${error.message}`);
  }
  return parseUnifiedChatAttachmentInspectionResponse(await response.json());
}

export async function requestUnifiedChatAgentJudgment(
  request: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  const apiKey = resolveOpenAiApiKey();
  if (!apiKey) throw new Error('AI proxy not configured');
  const response = await fetchWithTimeout(
    OPENAI_RESPONSES_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'x-kwilt-ai-job': 'agent_judgment',
      },
      body: JSON.stringify(request),
      signal,
    },
    OPENAI_TIMEOUT_MS,
  );
  if (!response.ok) {
    const errorText = await response.text();
    const error = parseOpenAiError(errorText);
    markOpenAiQuotaExceeded('agent judgment', response.status, errorText, apiKey);
    throw new Error(`Kwilt could not interpret that request: ${error.message}`);
  }
  return response.json();
}

function buildDevMockCoachChatReply(messages: CoachChatTurn[], options?: CoachChatOptions): string {
  const mode = options?.mode ?? 'default';
  const stepId = options?.workflowStepId ?? null;
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content?.trim() ?? '';

  // Keep this deterministic-ish but "fresh" enough for UI testing.
  const now = new Date();
  const target = new Date(now);
  target.setDate(target.getDate() + 30);
  const targetDate = target.toISOString().slice(0, 10);

  if (mode === 'goalCreation') {
    const title = lastUser ? `Make progress on: ${lastUser.slice(0, 48)}` : 'Draft a starter goal';
    const safeTitle = title.length > 72 ? `${title.slice(0, 69)}…` : title;
    return [
      'Draft ready.',
      '',
      'GOAL_PROPOSAL_JSON:',
      JSON.stringify(
        {
          title: safeTitle,
          description:
            'A dev mock goal (AI quota exceeded). Edit this title/description, then adopt when ready.',
          status: 'planned',
          targetDate,
          suggestedArcName: null,
          forceIntent: {
            'force-activity': 1,
            'force-connection': 1,
            'force-mastery': 1,
            'force-spirituality': 0,
          },
        },
        null,
        0
      ),
    ].join('\n');
  }

  if (mode === 'arcCreation') {
    return [
      'Draft ready.',
      '',
      'ARC_PROPOSAL_JSON:',
      JSON.stringify(
        {
          name: 'A new Arc (dev mock)',
          narrative:
            'A dev mock Arc because AI quota is exceeded. Rename it to match the identity you want to grow.',
          status: 'active',
        },
        null,
        0
      ),
    ].join('\n');
  }

  if (mode === 'firstTimeOnboarding') {
    // IdentityAspirationFlow expects structured JSON for several steps.
    // Return JSON-only (no markdown) so its parsers succeed.
    if (stepId === 'aspiration_generate') {
      const name = 'The Steady Self';
      return JSON.stringify(
        {
          name,
          narrative:
            "You are becoming someone who shows up steadily for what matters, especially when the excitement fades. The central shift is building trust through small visible choices instead of waiting for perfect motivation. Progress looks like opening the work, choosing one concrete action, and returning to it with care.",
          nextSmallStep: 'Pick one tiny action you can do in the next 10 minutes to move this Arc forward.',
        },
        null,
        0
      );
    }

    if (stepId === 'aspiration_quality_check') {
      return JSON.stringify(
        {
          total_score: 9.2,
          reasoning: 'Clear identity spine, grounded language, and grammatically clean.',
        },
        null,
        0
      );
    }

    if (stepId === 'arc_insights_generate') {
      return JSON.stringify(
        {
          strengths: [
            'Noticing what matters and returning to it without waiting for perfect conditions.',
            'Making small, steady commitments that compound over time.',
          ],
          growthEdges: [
            'Letting “good enough” count so momentum stays alive.',
            'Staying with the quieter middle stretch after the first burst of motivation.',
          ],
          pitfalls: [
            'Over-scoping the Arc and losing the next clear step.',
            'Interpreting a slow week as a signal to quit instead of to simplify.',
          ],
        },
        null,
        0
      );
    }

    if (stepId === 'arc_insights_quality_check') {
      return JSON.stringify(
        {
          total_score: 8.6,
          reasoning: 'Supportive tone, concrete invitations, no harsh/clinical framing.',
        },
        null,
        0
      );
    }

    // Default onboarding steps consume plain assistant copy; keep it short.
    return stepId ? `Got it. (dev mock reply for ${stepId})` : 'Got it. (dev mock reply)';
  }

  return 'Got it. (dev mock reply — AI quota exceeded)';
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number = OPENAI_TIMEOUT_MS,
  streamResponse = false,
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    // Environment (like Expo Go) may not support AbortController yet.
    devLog('fetchWithTimeout:no-abort-controller', { url, timeoutMs });
    return fetch(url, options);
  }

  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  else options.signal?.addEventListener('abort', abortFromCaller, { once: true });
  const timeoutId = setTimeout(() => {
    devLog('fetchWithTimeout:aborting', { url, timeoutMs });
    controller.abort();
    options.signal?.removeEventListener('abort', abortFromCaller);
  }, timeoutMs);
  devLog('fetchWithTimeout:dispatch', {
    url,
    timeoutMs,
    method: options.method ?? 'GET',
    hasBody: Boolean(options.body),
  });

  try {
    const start = Date.now();
    let nextOptions = options;
    if (AI_PROXY_BASE_URL && url.startsWith(AI_PROXY_BASE_URL)) {
      const headers = new Headers(options.headers ?? undefined);
      // Strip any accidental Authorization headers (we never ship an OpenAI key).
      headers.delete('Authorization');
      // Supabase Edge Functions gateway: include the project's publishable/anon key if configured.
      // This keeps the proxy callable even if "verify JWT" is enabled on the function.
      const supabaseKey = getEnvVar<string>('supabasePublishableKey')?.trim();
      if (supabaseKey) {
        headers.set('apikey', supabaseKey);
      }
      try {
        const installId = await getInstallId();
        headers.set('x-kwilt-install-id', installId);
      } catch {
        // If install id can't be resolved, proceed without it; the server will reject.
      }
      const isPro = Boolean(useEntitlementsStore.getState?.().isPro);
      headers.set('x-kwilt-is-pro', isPro ? 'true' : 'false');
      const accessToken = await getAccessToken().catch(() => null);
      if (accessToken?.trim()) headers.set('Authorization', `Bearer ${accessToken.trim()}`);
      headers.set('x-kwilt-client', 'kwilt-mobile');
      nextOptions = { ...options, headers };
    }

    const response = await (streamResponse ? expoFetch : fetch)(
      url,
      { ...nextOptions, signal: controller.signal },
    );
    devLog('fetchWithTimeout:response', {
      url,
      status: response.status,
      ok: response.ok,
      durationMs: Date.now() - start,
    });
    return response;
  } finally {
    // Expo's native fetch keeps delivering ReadableStream chunks after headers.
    // Preserve cancellation and the deadline until that native request settles.
    if (!streamResponse) {
      clearTimeout(timeoutId);
      options.signal?.removeEventListener('abort', abortFromCaller);
    }
  }
}

function logNetworkErrorDetails(
  context: 'arcs' | 'goals' | 'images' | 'coachChat',
  err: unknown
) {
  if (!__DEV__) {
    return;
  }

  const details: Record<string, unknown> = { context };
  if (err instanceof Error) {
    details.name = err.name;
    details.message = err.message;
    details.stack = err.stack;
    const maybeExtendedError = err as Error & Record<string, unknown>;
    if (typeof maybeExtendedError.status !== 'undefined') {
      details.status = maybeExtendedError.status;
    }
    if (typeof maybeExtendedError.code !== 'undefined') {
      details.code = maybeExtendedError.code;
    }
    if (typeof maybeExtendedError.cause !== 'undefined') {
      details.cause = maybeExtendedError.cause;
    }
  } else if (err && typeof err === 'object') {
    Object.assign(details, err as Record<string, unknown>);
  } else {
    details.raw = err;
  }
  console.warn(`[debug:${context}] network error details`, details);
}

let OPENAI_KEY_LOGGED = false;

function resolveOpenAiApiKey(): string | undefined {
  // No OpenAI keys are shipped in the client. If the proxy base URL is configured,
  // return a placeholder to keep existing callsites intact (Authorization is stripped
  // before dispatch in `fetchWithTimeout`).
  const enabled = Boolean(AI_PROXY_BASE_URL);
  if (__DEV__ && enabled && !OPENAI_KEY_LOGGED) {
    OPENAI_KEY_LOGGED = true;
    console.log('[ai] AI proxy configured – routing requests through proxy.');
  }
  return enabled ? 'kwilt-proxy' : undefined;
}

function resolveChatModel(): LlmModel {
  const state = typeof useAppStore.getState === 'function' ? useAppStore.getState() : undefined;
  const model = state?.llmModel;
  const isPro = Boolean(useEntitlementsStore.getState?.().isPro);

  // Safety: non-Pro users should never use GPT-5 tier models (cost control + plan differentiation).
  if (!isPro && (model === 'gpt-5.1' || model === 'gpt-5.2')) {
    return 'gpt-4o-mini';
  }

  if (model === 'gpt-4o' || model === 'gpt-4o-mini' || model === 'gpt-5.1' || model === 'gpt-5.2') {
    return model;
  }

  return 'gpt-4o-mini';
}

const ACTIVITY_ENRICHMENT_ACTIONS: ActivityAiEnrichmentAction[] = ['steps', 'triggers', 'details'];

export function normalizeActivityAiEnrichmentActions(
  actions: ActivityAiEnrichmentAction[] | null | undefined,
): ActivityAiEnrichmentAction[] {
  if (!Array.isArray(actions)) return ACTIVITY_ENRICHMENT_ACTIONS;
  const seen = new Set<ActivityAiEnrichmentAction>();
  const normalized: ActivityAiEnrichmentAction[] = [];
  actions.forEach((action) => {
    if (!ACTIVITY_ENRICHMENT_ACTIONS.includes(action)) return;
    if (seen.has(action)) return;
    seen.add(action);
    normalized.push(action);
  });
  return normalized;
}

export function buildActivityEnrichmentSystemPrompt(
  selectedActions: ActivityAiEnrichmentAction[],
  options: { areaCandidateCount?: number } = {},
): string {
  const selected = new Set(selectedActions);
  const includeDetails = selected.has('details');
  const includeSteps = selected.has('steps');
  const includeTriggers = selected.has('triggers');
  const hasAreaCandidates = (options.areaCandidateCount ?? 0) > 0;

  return (
    'You enrich a single to-do with helpful supporting details.\n' +
    'Return JSON only, matching the schema.\n' +
    `Requested AI actions: ${selectedActions.length > 0 ? selectedActions.join(', ') : 'none'}.\n` +
    (includeDetails
      ? '- details: add notes, tags, goalId, areaId, type, estimateMinutes, priority, or difficulty when useful.\n'
      : '- details is not requested: omit notes, tags, goalId, areaId, type, estimateMinutes, priority, and difficulty unless needed to satisfy another requested action.\n') +
    (includeSteps
      ? '- steps: add 0-6 short action steps when they make the to-do easier to start.\n'
      : '- steps is not requested: omit steps.\n') +
    (includeTriggers
      ? '- triggers: populate reminderAt, scheduledDate, and repeatRule.\n' +
        '  Use reminderAt for a nudge to act, scheduledDate for the day that nudge belongs to, and repeatRule for the assumed follow-up cadence.\n' +
        '  If no explicit date is present, choose a gentle future reminder during waking hours within the next 1-7 days when that would help the user start.\n' +
        '  If a mapped goal has a target date, use it to estimate urgency: near or overdue goals should get sooner reminders and a tighter cadence.\n' +
        '  If repetition is not explicit or strongly implied, return repeatRule as null.\n' +
        '  Do not invent hard deadlines; scheduledDate can be a soft planned day rather than a claimed deadline.\n' +
        '  Optionally return place with placeQuery, label, intent, trigger, and radiusM only when the to-do explicitly names a place or merchant.\n' +
        '  Keep placeQuery broad when the text does not identify a specific branch; never choose the nearest branch.\n'
      : '- triggers is not requested: omit reminderAt, scheduledDate, repeatRule, and place.\n') +
    '- notes: 1-3 short sentences, practical and specific.\n' +
    '- tags: 0-5 simple lowercase-ish tags (no #), like "errands", "outdoors".\n' +
    '- goalId: one id from Candidate goals if the to-do clearly belongs to an existing goal; otherwise omit or null.\n' +
    (hasAreaCandidates
      ? '- areaId: one id from Candidate areas if the to-do clearly belongs to one user-managed Area; otherwise omit or null.\n'
      : '- areaId: omit unless Candidate areas are provided.\n') +
    '- type: one of task|checklist|shopping_list|instructions|plan when a non-default type would fit better.\n' +
    '- reminderAt: ISO datetime only, in the future relative to Current time.\n' +
    '- scheduledDate: YYYY-MM-DD only when a day-level cue is useful.\n' +
    '- repeatRule: daily|weekly|weekdays|monthly|yearly only when the title clearly implies repetition.\n' +
    '- steps: 0-6 short action steps.\n' +
    '- estimateMinutes: integer minutes (5-180) if reasonable.\n' +
    '- priority: 1 (highest) to 3 if obvious, otherwise omit.\n' +
    '- difficulty: one of very_easy|easy|medium|hard|very_hard if obvious.\n' +
    'Important: avoid duplication.\n' +
    '- Do NOT repeat the user-provided notes.\n' +
    '- Do NOT propose tags that are already present in Existing tags.\n' +
    '- If provided a list of existing goal to-dos, avoid producing steps/notes that substantially duplicate those items.\n' +
    'Do not include any PII and do not invent constraints the user did not imply.'
  );
}

/**
 * Lightweight activity enrichment used by quick-add and manual creation flows.
 *
 * This is intentionally best-effort:
 * - returns null if OpenAI is unavailable (no key / quota exceeded / network error)
 * - callers only apply fields that the user hasn't already set
 */
export async function enrichActivityWithAI(
  params: EnrichActivityWithAiParams
): Promise<ActivityAiEnrichment | null> {
  try {
    if (isAiQuotaBlocked()) return null;
    const apiKey = resolveOpenAiApiKey();
    if (!apiKey) return null;

    const title = params.title?.trim() ?? '';
    if (!title) return null;
    const nowIso = new Date().toISOString();
    const selectedActions = normalizeActivityAiEnrichmentActions(params.selectedActions);

    const state = typeof useAppStore.getState === 'function' ? useAppStore.getState() : undefined;
    const goal =
      params.goalId && state?.goals ? state.goals.find((g) => g.id === params.goalId) ?? null : null;
    const goalTitle = goal?.title ?? null;
    const goalDescription = goal?.description ?? null;
    const goalDescriptionPlain = goalDescription ? richTextToPlainText(goalDescription) : null;
    const existingNotesPlain = params.existingNotes ? richTextToPlainText(params.existingNotes).trim() : '';
    const validActivityTypes: ActivityType[] = ['task', 'checklist', 'shopping_list', 'instructions', 'plan'];
    const validRepeatRules: ActivityRepeatRule[] = ['daily', 'weekly', 'weekdays', 'monthly', 'yearly'];
    const includeDetails = selectedActions.includes('details');
    const goalCandidates =
      state?.goals
        ?.filter((g) => typeof g?.id === 'string' && typeof g?.title === 'string' && g.title.trim().length > 0)
        .slice(0, 40)
        .map((g) => {
          const plainDescription = g.description ? richTextToPlainText(g.description).trim() : '';
          return {
            id: g.id,
            title: g.title.trim(),
            description: plainDescription ? plainDescription.slice(0, 220) : null,
          };
        }) ?? [];
    const validGoalIds = new Set(goalCandidates.map((g) => g.id));
    const areaCandidates =
      includeDetails && state?.activityAreas
        ? getActiveActivityAreas(state.activityAreas)
            .filter((area) => typeof area.id === 'string' && typeof area.label === 'string' && area.label.trim().length > 0)
            .slice(0, 24)
            .map((area) => ({ id: area.id, label: area.label.trim() }))
        : [];
    const validAreaIds = new Set(areaCandidates.map((area) => area.id));

    const arc =
      goal?.arcId && state?.arcs ? state.arcs.find((a) => a.id === goal.arcId) ?? null : null;
    const arcNarrativePlain = arc?.narrative ? richTextToPlainText(arc.narrative) : null;

    const siblingActivitiesOnGoal =
      params.goalId && state?.activities
        ? state.activities
            .filter((a) => a.goalId === params.goalId)
            .filter((a) => (params.activityId ? a.id !== params.activityId : true))
            // Best-effort: avoid echoing the same title as the newly created activity in the "avoid duplicates" list.
            .filter((a) => (a.title ?? '').trim().toLowerCase() !== title.toLowerCase())
            .slice(0, 14)
        : [];

    const systemPrompt = buildActivityEnrichmentSystemPrompt(selectedActions, {
      areaCandidateCount: areaCandidates.length,
    });

    const userPrompt = [
      `To-do title: ${title}`,
      `Current time: ${nowIso}`,
      `Requested AI actions: ${selectedActions.length > 0 ? selectedActions.join(', ') : 'none'}`,
      params.activityType ? `To-do type: ${String(params.activityType).trim()}` : 'To-do type: (unknown)',
      goalTitle ? `Goal: ${goalTitle}` : 'Goal: (none)',
      goalDescriptionPlain ? `Goal context: ${goalDescriptionPlain}` : 'Goal context: (none)',
      goal?.targetDate ? `Goal target date: ${goal.targetDate}` : 'Goal target date: (none)',
      goal?.priority ? `Goal priority: ${goal.priority}` : 'Goal priority: (none)',
      goalCandidates.length > 0
        ? [
            'Candidate goals for linking (choose goalId only from this list):',
            ...goalCandidates.map((g) => {
              const description = g.description ? ` — ${g.description}` : '';
              return `- ${g.id}: ${g.title}${description}`;
            }),
          ].join('\n')
        : 'Candidate goals for linking: (none)',
      areaCandidates.length > 0
        ? [
            'Candidate areas for areaId (choose areaId only from this list):',
            ...areaCandidates.map((area) => `- ${area.id}: ${area.label}`),
          ].join('\n')
        : 'Candidate areas for areaId: (none)',
      arc?.name ? `Arc: ${arc.name}` : 'Arc: (none)',
      arcNarrativePlain ? `Arc narrative: ${arcNarrativePlain}` : 'Arc narrative: (none)',
      existingNotesPlain
        ? `Existing notes (do not repeat, only augment if useful): ${existingNotesPlain}`
        : 'Existing notes: (none)',
      Array.isArray(params.existingTags) && params.existingTags.length > 0
        ? `Existing tags (avoid duplicates): ${params.existingTags.join(', ')}`
        : 'Existing tags: (none)',
      siblingActivitiesOnGoal.length > 0
        ? [
            'Other existing to-dos on this goal (avoid duplicating these; make this to-do complementary):',
            ...siblingActivitiesOnGoal.map((a) => `- ${String(a.title ?? '').trim()} (status: ${String(a.status ?? '')})`),
          ].join('\n')
        : 'Other existing to-dos on this goal: (none)',
    ].join('\n');

    const body = {
      model: resolveChatModel(),
      temperature: 0.4,
      max_tokens: 450,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'activity_enrichment',
          schema: {
            type: 'object',
            properties: {
              notes: { type: 'string' },
              tags: { type: 'array', items: { type: 'string' }, maxItems: 5 },
              goalId: { type: ['string', 'null'] },
              areaId: { type: ['string', 'null'] },
              type: { type: 'string', enum: validActivityTypes },
              reminderAt: { type: ['string', 'null'] },
              scheduledDate: { type: ['string', 'null'] },
              repeatRule: { type: ['string', 'null'], enum: [...validRepeatRules, null] },
              steps: {
                type: 'array',
                maxItems: 6,
                items: {
                  type: 'object',
                  properties: { title: { type: 'string' } },
                  required: ['title'],
                  additionalProperties: false,
                },
              },
              estimateMinutes: { type: 'integer', minimum: 5, maximum: 180 },
              priority: { type: 'integer', enum: [1, 2, 3] },
              difficulty: {
                type: 'string',
                enum: ['very_easy', 'easy', 'medium', 'hard', 'very_hard'],
              },
              place: {
                type: 'object',
                properties: {
                  placeQuery: { type: 'string' },
                  label: { type: 'string' },
                  trigger: { type: 'string', enum: ['arrive', 'leave'] },
                  radiusM: { type: 'integer', minimum: 15, maximum: 5000 },
                  intent: {
                    type: 'string',
                    enum: ['pickup', 'dropoff', 'visit', 'doable_there'],
                  },
                },
                required: ['placeQuery', 'intent', 'trigger', 'radiusM'],
                additionalProperties: false,
              },
            },
            additionalProperties: false,
          },
        },
      },
      messages: [
        { role: 'system' as const, content: truncateMessageContent(systemPrompt) },
        { role: 'user' as const, content: truncateMessageContent(userPrompt) },
      ],
    };

    const response = await fetchWithTimeout(
      OPENAI_COMPLETIONS_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'x-kwilt-ai-job': 'lightweight_helper',
        },
        body: JSON.stringify(body),
      },
      OPENAI_TIMEOUT_MS
    );

    if (!response.ok) {
      const errorText = await response.text();
      markOpenAiQuotaExceeded('activityEnrichment', response.status, errorText, apiKey);
      return null;
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) return null;
    const parsed = JSON.parse(content) as Partial<ActivityAiEnrichment> | null;
    return normalizeActivityAiEnrichmentResponse(parsed, {
      validGoalIds,
      validAreaIds,
      validActivityTypes,
      validRepeatRules,
    });
  } catch {
    return null;
  }
}

export async function inferActivitySchedulingDomainWithAI(params: {
  title: string;
  goalTitle?: string | null;
  goalDescriptionPlain?: string | null;
}): Promise<string | null> {
  try {
    if (isAiQuotaBlocked()) return null;
    const apiKey = resolveOpenAiApiKey();
    if (!apiKey) return null;

    const title = String(params.title ?? '').trim();
    if (!title) return null;

    const systemPrompt =
      'You classify a to-do into a scheduling domain.\n' +
      'Return JSON only, matching the schema.\n' +
      'Domains should be one of: work|personal|health|family|home|finance|learning|social|other.\n' +
      'Choose the best single domain.\n' +
      'Do not include any PII and do not add extra keys.';

    const userPrompt = [
      `To-do title: ${title}`,
      params.goalTitle ? `Goal: ${String(params.goalTitle).trim()}` : 'Goal: (none)',
      params.goalDescriptionPlain
        ? `Goal context: ${String(params.goalDescriptionPlain).trim()}`
        : 'Goal context: (none)',
    ].join('\n');

    const body = {
      model: resolveChatModel(),
      temperature: 0.1,
      max_tokens: 120,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'scheduling_domain',
          schema: {
            type: 'object',
            properties: {
              domain: {
                type: 'string',
                enum: ['work', 'personal', 'health', 'family', 'home', 'finance', 'learning', 'social', 'other'],
              },
            },
            required: ['domain'],
            additionalProperties: false,
          },
        },
      },
      messages: [
        { role: 'system' as const, content: truncateMessageContent(systemPrompt) },
        { role: 'user' as const, content: truncateMessageContent(userPrompt) },
      ],
    };

    const response = await fetchWithTimeout(
      OPENAI_COMPLETIONS_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'x-kwilt-ai-job': 'lightweight_helper',
        },
        body: JSON.stringify(body),
      },
      OPENAI_TIMEOUT_MS
    );

    if (!response.ok) {
      const errorText = await response.text();
      markOpenAiQuotaExceeded('schedulingDomain', response.status, errorText, apiKey);
      return null;
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) return null;
    const parsed = JSON.parse(content) as { domain?: string } | null;
    const domain = typeof parsed?.domain === 'string' ? parsed.domain.trim() : '';
    if (!domain) return null;
    return domain;
  } catch {
    return null;
  }
}

/**
 * Cheap/single-shot tag suggestion helper.
 *
 * This deliberately avoids the full Coach chat runtime (memory + tools) and always
 * uses a low-cost model with a tight token budget.
 */
export async function suggestActivityTagsWithAi(
  params: SuggestActivityTagsWithAiParams
): Promise<string[] | null> {
  try {
    if (isAiQuotaBlocked()) return null;
    const apiKey = resolveOpenAiApiKey();
    if (!apiKey) return null;

    const title = (params.activityTitle ?? '').trim();
    if (!title) return null;

    const maxTags = typeof params.maxTags === 'number' ? Math.max(1, Math.min(8, params.maxTags)) : 4;
    const notesPlain = params.activityNotes ? richTextToPlainText(params.activityNotes).trim() : '';
    const goalTitle = (params.goalTitle ?? '').trim();

    const tagHistoryEntries = params.tagHistory ? Object.values(params.tagHistory) : [];
    const tagHistoryCompact = tagHistoryEntries
      .slice()
      .sort((a, b) => {
        const aT = Date.parse(a.lastUsedAt);
        const bT = Date.parse(b.lastUsedAt);
        if (Number.isFinite(aT) && Number.isFinite(bT)) return bT - aT;
        return (b.totalUses ?? 0) - (a.totalUses ?? 0);
      })
      .slice(0, 30)
      .map((entry) => {
        const examples = (entry.recentUses ?? [])
          .slice(0, 1)
          .map((u) => `${u.activityTitle} [${u.activityType}]`)
          .join('');
        return examples ? `${entry.tag} (e.g. ${examples})` : entry.tag;
      })
      .join(' | ');

    const model: LlmModel = 'gpt-4o-mini';
    const systemPrompt =
      'You suggest a few simple user tags for a single to-do.\n' +
      '- Prefer using tags from TAG HISTORY when they fit.\n' +
      '- Only invent new tags if none of the existing tags match.\n' +
      '- Tags should be short (1–2 words), lowercase-ish, no #, no punctuation.\n' +
      `- Output EXACTLY one line: TAGS_JSON: {"tags":["tag1","tag2",...]}\n` +
      `- Include 0–${maxTags} tags. Do not include any other text.`;

    const userPrompt = [
      `To-do title: ${title}`,
      goalTitle ? `Goal: ${goalTitle}` : null,
      notesPlain ? `Notes: ${notesPlain.slice(0, 600)}` : null,
      tagHistoryCompact ? `TAG HISTORY: ${tagHistoryCompact}` : 'TAG HISTORY: (none)',
      'Pick the best tags for this to-do.',
    ]
      .filter(Boolean)
      .join('\n');

    const body = {
      model,
      temperature: 0.2,
      max_tokens: 80,
      messages: [
        { role: 'system' as const, content: truncateMessageContent(systemPrompt) },
        { role: 'user' as const, content: truncateMessageContent(userPrompt) },
      ],
    };

    const response = await fetchWithTimeout(
      OPENAI_COMPLETIONS_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'x-kwilt-ai-job': 'lightweight_helper',
        },
        body: JSON.stringify(body),
      },
      OPENAI_TIMEOUT_MS
    );

    if (!response.ok) {
      const errorText = await response.text();
      const proxy = parseKwiltProxyError(errorText);
      markOpenAiQuotaExceeded('suggestTags', response.status, errorText, apiKey);
      if (proxy?.code === 'quota_exceeded') {
        throw new KwiltAiQuotaExceededError({
          message: 'AI credits exhausted',
          retryAt: proxy.retryAt,
        });
      }
      return null;
    }

    const data = await response.json();
    const content = (data?.choices?.[0]?.message?.content as string | undefined) ?? '';
    const line = content
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.toUpperCase().startsWith('TAGS_JSON:')) ?? '';
    if (!line) return null;

    const jsonPart = line.replace(/^TAGS_JSON:\s*/i, '').trim();
    const parsed = JSON.parse(jsonPart) as { tags?: unknown };
    const tags = sanitizeSuggestedTags(parsed?.tags, maxTags);
    return tags;
  } catch (err) {
    // Propagate quota errors so callers can hard-stop and paywall.
    if (err instanceof KwiltAiQuotaExceededError) {
      throw err;
    }
    return null;
  }
}

export type WritingRefinePreset =
  | 'fix'
  | 'simplify'
  | 'shorten'
  | 'expand'
  | 'bullets'
  | 'custom';

type RefineWritingParams = {
  text: string;
  preset: WritingRefinePreset;
  /**
   * Required for `custom`, optional for others (appended to preset instruction).
   */
  instruction?: string;
  /**
   * Optional, best-effort guardrail for very long inputs.
   */
  maxChars?: number;
};

/**
 * Lightweight writing refinement for inline field editors (LongTextField, etc).
 * Best-effort:
 * - returns null if OpenAI is unavailable (no key / quota exceeded / network error)
 * - does not touch Coach conversation memory
 */
export async function refineWritingWithAI(params: RefineWritingParams): Promise<string | null> {
  try {
    if (isAiQuotaBlocked()) return null;
    const apiKey = resolveOpenAiApiKey();
    if (!apiKey) return null;

    const raw = params.text ?? '';
    const trimmed = raw.trim();
    if (!trimmed) return null;

    const maxChars = typeof params.maxChars === 'number' && params.maxChars > 0 ? params.maxChars : 6000;
    const safeText = trimmed.length > maxChars ? trimmed.slice(0, maxChars) : trimmed;

    const presetInstruction =
      params.preset === 'fix'
        ? 'Fix grammar and improve clarity while preserving the original meaning and voice.'
        : params.preset === 'simplify'
          ? 'Simplify the writing (clearer, fewer complex clauses) while preserving meaning and voice.'
          : params.preset === 'shorten'
            ? 'Make this shorter and tighter while preserving meaning and voice.'
            : params.preset === 'expand'
              ? 'Expand slightly with richer detail, but do not add new factual claims. Preserve meaning and voice.'
              : params.preset === 'bullets'
                ? 'Rewrite as concise bullet points (use "- " prefix). Preserve meaning and voice.'
                : 'Follow the user instruction to rewrite the text while preserving meaning and voice.';

    const userInstruction = (params.instruction ?? '').trim();
    const effectiveInstruction =
      params.preset === 'custom'
        ? userInstruction
        : userInstruction
          ? `${presetInstruction}\nAdditional instruction: ${userInstruction}`
          : presetInstruction;

    if (params.preset === 'custom' && !effectiveInstruction) {
      return null;
    }

    const systemPrompt =
      'You are a careful writing assistant.\n' +
      '- Preserve the user’s meaning and first-person voice.\n' +
      '- Do not invent facts.\n' +
      '- Keep paragraph breaks unless instructed otherwise.\n' +
      '- Output ONLY the rewritten text (no preface, no quotes).';

    const userPrompt = [
      `Instruction: ${effectiveInstruction}`,
      '',
      'Text to rewrite:',
      safeText,
    ].join('\n');

    const body = {
      model: resolveChatModel(),
      temperature: 0.35,
      max_tokens: 900,
      messages: [
        { role: 'system' as const, content: systemPrompt },
        { role: 'user' as const, content: userPrompt },
      ],
    };

    const response = await fetchWithTimeout(
      OPENAI_COMPLETIONS_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'x-kwilt-ai-job': 'lightweight_helper',
        },
        body: JSON.stringify(body),
      },
      OPENAI_TIMEOUT_MS
    );

    if (!response.ok) {
      const errorText = await response.text();
      markOpenAiQuotaExceeded('coachChat', response.status, errorText, apiKey);
      return null;
    }

    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    const next = String(content ?? '').trim();
    if (!next) return null;
    return next;
  } catch {
    return null;
  }
}
