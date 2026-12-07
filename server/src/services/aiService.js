/**
 * AI-Powered Structured Research Intelligence Service
 * Supports Google Gemini (@google/genai), Groq, and OpenAI REST APIs
 * with controlled AbortController timeouts, bounded exponential retry with jitter,
 * bidirectional Gemini <-> Groq fallback, and non-secret telemetry logging.
 */

const axios = require('axios');
const { GoogleGenAI } = require('@google/genai');

class AIConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AIConfigurationError';
    this.status = 503;
    this.isOperational = true;
    this.code = 'AI_CONFIGURATION_ERROR';
  }
}

class AIValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AIValidationError';
    this.status = 400;
    this.isOperational = true;
    this.code = 'AI_VALIDATION_ERROR';
  }
}

class AISchemaValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AISchemaValidationError';
    this.status = 502;
    this.isOperational = true;
    this.code = 'AI_SCHEMA_VALIDATION_ERROR';
  }
}

class AIServiceError extends Error {
  constructor(message, statusCode = 502, isTransient = false, meta = {}) {
    super(sanitizeErrorMessage(message));
    this.name = 'AIServiceError';
    this.status = statusCode;
    this.isTransient = isTransient;
    this.fallbackEligible = meta.fallbackEligible !== undefined ? meta.fallbackEligible : isTransient;
    this.code = meta.code || (statusCode === 408 || statusCode === 504 ? 'AI_TIMEOUT' : 'AI_SERVICE_ERROR');
    this.retryAfterMs = meta.retryAfterMs || null;
    this.isOperational = true;
  }
}

function sanitizeErrorMessage(msg) {
  if (typeof msg !== 'string') return '';
  return msg
    .replace(/AIza[0-9A-Za-z-_]{35}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/gsk_[0-9A-Za-z]{20,}/g, '[REDACTED_GROQ_KEY]')
    .replace(/sk-[0-9A-Za-z]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z._-]+/gi, 'Bearer [REDACTED]')
    .replace(/key=[^&\s]+/gi, 'key=[REDACTED]');
}

const DEFAULT_CONFIG = {
  geminiModel: 'gemini-3-flash-preview',
  groqModel: 'openai/gpt-oss-120b',
  groqApiUrl: 'https://api.groq.com/openai/v1/chat/completions',
  openaiModel: 'gpt-4o',
  openaiApiUrl: 'https://api.openai.com/v1/chat/completions',
  timeoutMs: 30000,
  maxRetries: 2,
  retryBaseDelayMs: 1000,
  maxRetryDurationMs: 20000,
  maxChunkChars: 16000,
  chunkOverlapChars: 1000,
  maxChunks: 6,
};

const PLACEHOLDER_VALUES = new Set([
  '',
  'your_new_gemini_api_key',
  'your-gemini-api-key',
  'your_gemini_model_id',
  'your_new_groq_api_key',
  'your-groq-api-key',
  'your_supported_groq_model_id',
  'your_new_openai_api_key',
  'your-openai-api-key',
]);

const SYSTEM_PROMPT = `You are an expert academic research assistant producing rigorous, faithful structured summaries of academic research papers.

You must return a valid JSON object matching the following schema:
{
  "researchTitle": "The exact title of the research paper as stated in the document (or fallback title provided).",
  "researchProblem": "The specific research problem, challenge, or knowledge gap addressed by the paper.",
  "objective": "The primary goal, hypothesis, or research objective of the study.",
  "methodology": "The technical approach, datasets, experimental setup, tools, or theoretical frameworks used.",
  "datasetContext": "Explicit datasets, benchmarks, sample size, or study context evaluated in the work.",
  "keyFindings": [
    "Key finding or empirical result 1 directly reported by the authors",
    "Key finding or empirical result 2 directly reported by the authors"
  ],
  "conclusion": "Concise synthesis of the authors' main conclusion supported by the results.",
  "limitations": [
    "Limitation, constraint, or threat to validity 1",
    "Limitation, constraint, or threat to validity 2"
  ],
  "futureScope": [
    "Future research direction or open extension explicitly suggested by the authors"
  ]
}

STRICT GUIDELINES:
1. Grounding: Rely ONLY on facts directly stated in the provided text. Never assume, extrapolate, or fabricate information.
2. Missing Information: If the paper does not provide enough information for a core field, explicitly state: "The provided document does not contain sufficient information to determine the [field name]."
3. Limitations: Do not treat the absence of an explicit limitations section as proof that the research has no limitations. If limitations are not stated, state: "The authors do not explicitly report limitations in the provided document."
4. Findings: List only empirical results, metrics, or concrete conclusions explicitly claimed by the authors. Distinguish reported findings from interpretations.
5. Format: Return ONLY raw JSON matching the schema. No markdown backticks, no conversational commentary.`;

function isPlaceholderOrEmpty(val) {
  if (!val || typeof val !== 'string') return true;
  return PLACEHOLDER_VALUES.has(val.trim());
}

function getPositiveIntEnv(name, fallback, min = 0, max = 300000) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  return Math.min(max, Math.floor(parsed));
}

function getReliabilityConfig(options = {}) {
  const timeoutMs =
    options.timeoutMs !== undefined && Number(options.timeoutMs) > 0
      ? Number(options.timeoutMs)
      : getPositiveIntEnv('AI_REQUEST_TIMEOUT_MS', DEFAULT_CONFIG.timeoutMs, 100, 180000);

  const maxRetries =
    options.maxRetries !== undefined
      ? Math.max(0, Number(options.maxRetries))
      : getPositiveIntEnv('AI_MAX_RETRIES', DEFAULT_CONFIG.maxRetries, 0, 5);

  const retryBaseDelayMs =
    options.initialBackoffMs !== undefined
      ? Math.max(0, Number(options.initialBackoffMs))
      : getPositiveIntEnv('AI_RETRY_BASE_DELAY_MS', DEFAULT_CONFIG.retryBaseDelayMs, 0, 30000);

  const maxRetryDurationMs =
    options.maxRetryDurationMs !== undefined
      ? Math.max(0, Number(options.maxRetryDurationMs))
      : getPositiveIntEnv('AI_MAX_RETRY_DURATION_MS', DEFAULT_CONFIG.maxRetryDurationMs, 0, 120000);

  return {
    timeoutMs,
    maxRetries,
    retryBaseDelayMs,
    maxRetryDurationMs,
  };
}

function getProviderApiKey(provider, options = {}) {
  if (provider === 'gemini') return (options.apiKey || process.env.GEMINI_API_KEY || '').trim();
  if (provider === 'groq') return (options.apiKey || process.env.GROQ_API_KEY || '').trim();
  if (provider === 'openai') return (options.apiKey || process.env.OPENAI_API_KEY || '').trim();
  return '';
}

function isProviderKeyConfigured(provider) {
  return !isPlaceholderOrEmpty(getProviderApiKey(provider));
}

function getActiveProvider() {
  if (process.env.AI_PROVIDER && process.env.AI_PROVIDER.trim()) {
    return process.env.AI_PROVIDER.toLowerCase().trim();
  }
  return 'gemini';
}

function getModelForProvider(provider, options = {}) {
  if (provider === 'gemini') {
    if (options.model && !isPlaceholderOrEmpty(options.model)) return options.model.trim();
    const envModel = process.env.GEMINI_MODEL;
    if (!isPlaceholderOrEmpty(envModel)) return envModel.trim();
    return DEFAULT_CONFIG.geminiModel;
  }
  if (provider === 'groq') {
    if (options.model && !isPlaceholderOrEmpty(options.model)) return options.model.trim();
    const envModel = process.env.GROQ_MODEL;
    if (!isPlaceholderOrEmpty(envModel)) return envModel.trim();
    return DEFAULT_CONFIG.groqModel;
  }
  if (provider === 'openai') {
    if (options.model && !isPlaceholderOrEmpty(options.model)) return options.model.trim();
    const envModel = process.env.OPENAI_MODEL;
    if (!isPlaceholderOrEmpty(envModel)) return envModel.trim();
    return DEFAULT_CONFIG.openaiModel;
  }
  return '';
}

function getActiveModel() {
  return getModelForProvider(getActiveProvider());
}

/**
 * Summary Generation uses Groq (openai/gpt-oss-120b) as PRIMARY AI provider
 * with Gemini as SECONDARY FALLBACK, isolated from Gap Analysis / Recommendations.
 * In NODE_ENV=test, honors explicit AI_PROVIDER overrides so legacy Gemini unit/route
 * tests remain backward-compatible; otherwise defaults Summary to 'groq'.
 */
function getSummaryProvider(options = {}) {
  if (options.provider && typeof options.provider === 'string' && options.provider.trim()) {
    return options.provider.toLowerCase().trim();
  }
  if (process.env.NODE_ENV === 'test' && process.env.AI_PROVIDER && process.env.AI_PROVIDER.trim()) {
    return process.env.AI_PROVIDER.toLowerCase().trim();
  }
  return 'groq';
}

function getSummaryModel(options = {}) {
  return getModelForProvider(getSummaryProvider(options), options);
}

function getSummaryFallbackProvider(primaryProvider, options = {}) {
  const configured =
    options.fallbackProvider ||
    (process.env.NODE_ENV === 'test' ? process.env.AI_FALLBACK_PROVIDER : 'gemini');
  return getFallbackProvider(primaryProvider, {
    ...options,
    fallbackProvider: configured,
  });
}

function isSummaryConfigured() {
  const primary = getSummaryProvider();
  if (isProviderKeyConfigured(primary)) return true;
  const fallback = getSummaryFallbackProvider(primary);
  return Boolean(fallback && isProviderKeyConfigured(fallback));
}

function getFallbackProvider(primaryProvider, options = {}) {
  if (options.noFallback) return null;
  const configuredFallback = (options.fallbackProvider || process.env.AI_FALLBACK_PROVIDER || '').toLowerCase().trim();
  if (configuredFallback === 'none' || configuredFallback === 'off' || configuredFallback === 'false') {
    return null;
  }

  let candidate = configuredFallback && configuredFallback !== primaryProvider
    ? configuredFallback
    : (primaryProvider === 'gemini' ? 'groq' : primaryProvider === 'groq' ? 'gemini' : null);
  if (!candidate || candidate === primaryProvider) return null;
  if (!['gemini', 'groq', 'openai'].includes(candidate)) return null;

  const hasExplicitFallbackKey = Boolean(options.fallbackApiKey && !isPlaceholderOrEmpty(options.fallbackApiKey));
  if (!hasExplicitFallbackKey && !isProviderKeyConfigured(candidate)) {
    return null;
  }
  return candidate;
}

function isConfigured() {
  const provider = getActiveProvider();
  if (isProviderKeyConfigured(provider)) return true;
  const fallback = getFallbackProvider(provider);
  return Boolean(fallback && isProviderKeyConfigured(fallback));
}

function validateConfiguration() {
  const primaryProvider = getActiveProvider();
  const supported = ['gemini', 'groq', 'openai'];
  const errors = [];
  const warnings = [];

  if (!supported.includes(primaryProvider)) {
    errors.push(`Unsupported AI_PROVIDER '${primaryProvider}'. Must be one of: gemini, groq, openai.`);
  }

  const primaryConfigured = supported.includes(primaryProvider) && isProviderKeyConfigured(primaryProvider);
  const primaryModel = supported.includes(primaryProvider) ? getModelForProvider(primaryProvider) : null;

  if (supported.includes(primaryProvider) && !primaryConfigured) {
    warnings.push(`Primary provider (${primaryProvider}) API key is not configured.`);
  }

  if (primaryProvider === 'gemini' && primaryModel === 'gemini-3.8-flash') {
    warnings.push('GEMINI_MODEL=gemini-3.8-flash has exhibited upstream 504 DEADLINE_EXCEEDED stalls; gemini-3-flash-preview is recommended.');
  }

  const fallbackProvider = supported.includes(primaryProvider) ? getFallbackProvider(primaryProvider) : null;
  const fallbackConfigured = Boolean(fallbackProvider && isProviderKeyConfigured(fallbackProvider));
  const fallbackModel = fallbackProvider ? getModelForProvider(fallbackProvider) : null;

  if (primaryProvider === 'gemini' && !fallbackConfigured) {
    warnings.push('No AI fallback provider configured (set GROQ_API_KEY and AI_FALLBACK_PROVIDER=groq for automatic fallback).');
  }

  const reliability = getReliabilityConfig();
  if (process.env.AI_REQUEST_TIMEOUT_MS && Number(process.env.AI_REQUEST_TIMEOUT_MS) < 1000) {
    warnings.push('AI_REQUEST_TIMEOUT_MS is below 1000ms; external AI requests may time out prematurely.');
  }

  const summaryPrimaryProvider = getSummaryProvider();
  const summaryPrimaryModel = getSummaryModel();
  const summaryPrimaryConfigured = supported.includes(summaryPrimaryProvider) && isProviderKeyConfigured(summaryPrimaryProvider);
  const summaryFallbackProvider = supported.includes(summaryPrimaryProvider) ? getSummaryFallbackProvider(summaryPrimaryProvider) : null;
  const summaryFallbackModel = summaryFallbackProvider ? getModelForProvider(summaryFallbackProvider) : null;
  const summaryFallbackConfigured = Boolean(summaryFallbackProvider && isProviderKeyConfigured(summaryFallbackProvider));

  return {
    valid: errors.length === 0 && (primaryConfigured || fallbackConfigured || summaryPrimaryConfigured || summaryFallbackConfigured),
    primaryProvider,
    primaryModel,
    primaryConfigured,
    fallbackProvider,
    fallbackModel,
    fallbackConfigured,
    summaryPrimaryProvider,
    summaryPrimaryModel,
    summaryPrimaryConfigured,
    summaryFallbackProvider,
    summaryFallbackModel,
    summaryFallbackConfigured,
    timeoutMs: reliability.timeoutMs,
    maxRetries: reliability.maxRetries,
    maxRetryDurationMs: reliability.maxRetryDurationMs,
    warnings,
    errors,
  };
}

function logTelemetry({ provider, model, attempt, maxAttempts, durationMs, errorCategory, status, finalStatus }) {
  if (process.env.NODE_ENV === 'test') return;
  const parts = [
    `provider=${provider}`,
    `model=${model}`,
    `attempt=${attempt}/${maxAttempts}`,
    `durationMs=${durationMs}`,
    `status=${status}`,
  ];
  if (errorCategory) parts.push(`errorCategory=${errorCategory}`);
  if (finalStatus) parts.push(`finalStatus=${finalStatus}`);
  console.info(`[AI Telemetry] ${parts.join(' ')}`);
}

function parseRetryAfterMs(retryAfterHeader, errMessage = '') {
  if (retryAfterHeader !== undefined && retryAfterHeader !== null) {
    const asNumber = Number(retryAfterHeader);
    if (Number.isFinite(asNumber) && asNumber >= 0) {
      return Math.round(asNumber * 1000);
    }
    const asDate = Date.parse(String(retryAfterHeader));
    if (!Number.isNaN(asDate)) {
      return Math.max(0, asDate - Date.now());
    }
  }
  const retryMatch = String(errMessage).match(/retry(?:Delay| in)\s*[:=]?\s*["']?(\d+(?:\.\d+)?)s/i);
  if (retryMatch) {
    const sec = Number(retryMatch[1]);
    if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000);
  }
  return null;
}

function isPermanentQuotaExhausted(msg = '', code = '', type = '') {
  const lower = String(msg).toLowerCase();
  const c = String(code).toLowerCase();
  const t = String(type).toLowerCase();
  return (
    c === 'insufficient_quota' ||
    c === 'credit_balance_exhausted' ||
    t === 'insufficient_quota' ||
    lower.includes('exceeded your current quota') ||
    lower.includes('generaterequestsperday') ||
    lower.includes('billing details') ||
    lower.includes('credits remaining') ||
    (lower.includes('resource_exhausted') && lower.includes('quota'))
  );
}

function capitalize(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

/**
 * Split long document text into bounded overlapping chunks along paragraph boundaries.
 */
function chunkText(text, maxChars = DEFAULT_CONFIG.maxChunkChars, overlapChars = DEFAULT_CONFIG.chunkOverlapChars) {
  const normalized = typeof text === 'string' ? text.replace(/\n{3,}/g, '\n\n').trim() : '';
  if (!normalized || normalized.length <= maxChars) {
    return [normalized];
  }

  const chunks = [];
  let startIndex = 0;

  while (startIndex < normalized.length && chunks.length < DEFAULT_CONFIG.maxChunks) {
    let endIndex = startIndex + maxChars;

    if (endIndex < normalized.length) {
      const paragraphBreak = normalized.lastIndexOf('\n\n', endIndex);
      if (paragraphBreak > startIndex + maxChars * 0.6) {
        endIndex = paragraphBreak + 2;
      } else {
        const sentenceBreak = normalized.lastIndexOf('. ', endIndex);
        if (sentenceBreak > startIndex + maxChars * 0.6) {
          endIndex = sentenceBreak + 2;
        }
      }
    } else {
      endIndex = normalized.length;
    }

    const chunk = normalized.slice(startIndex, endIndex).trim();
    if (chunk.length > 0) {
      chunks.push(chunk);
    }

    if (endIndex >= normalized.length) break;
    startIndex = Math.max(startIndex + 1, endIndex - overlapChars);
  }

  return chunks;
}

function normalizeTokenUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const promptTokens = usage.prompt_tokens ?? usage.promptTokenCount ?? usage.promptTokens ?? null;
  const completionTokens = usage.completion_tokens ?? usage.candidatesTokenCount ?? usage.completionTokens ?? null;
  const totalTokens =
    usage.total_tokens ??
    usage.totalTokenCount ??
    usage.totalTokens ??
    (promptTokens != null && completionTokens != null ? promptTokens + completionTokens : null);
  const reasoningTokens = usage.completion_tokens_details?.reasoning_tokens ?? usage.reasoningTokens ?? null;

  if (promptTokens == null && completionTokens == null && totalTokens == null) {
    return null;
  }

  return {
    promptTokens,
    completionTokens,
    totalTokens,
    ...(reasoningTokens != null ? { reasoningTokens } : {}),
  };
}

function mergeTokenUsage(usages = []) {
  const valid = usages.map(normalizeTokenUsage).filter(Boolean);
  if (valid.length === 0) return null;
  return valid.reduce(
    (acc, item) => ({
      promptTokens: (acc.promptTokens || 0) + (item.promptTokens || 0),
      completionTokens: (acc.completionTokens || 0) + (item.completionTokens || 0),
      totalTokens: (acc.totalTokens || 0) + (item.totalTokens || 0),
      ...(acc.reasoningTokens != null || item.reasoningTokens != null
        ? { reasoningTokens: (acc.reasoningTokens || 0) + (item.reasoningTokens || 0) }
        : {}),
    }),
    { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
  );
}

/**
 * Validates and normalizes structured summary output against required schema.
 */
function validateStructuredSummary(data, paperMeta = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new AISchemaValidationError('AI output is not a valid JSON object');
  }

  const cleanString = (val, fieldName) => {
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
    if (Array.isArray(val) && val.length > 0) return val.map((v) => String(v)).join(' ').trim();
    return `The provided document does not contain sufficient information to determine the ${fieldName}.`;
  };

  const cleanOptionalString = (val) => {
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
    if (Array.isArray(val) && val.length > 0) return val.map((v) => String(v)).join(' ').trim();
    return undefined;
  };

  const cleanArray = (val, fieldName) => {
    if (Array.isArray(val) && val.length > 0) {
      const items = val.map((item) => String(item).trim()).filter(Boolean);
      if (items.length > 0) return items;
    }
    if (typeof val === 'string' && val.trim().length > 0) {
      const splitItems = val.split(/\n+|•|- /).map((s) => s.trim()).filter(Boolean);
      if (splitItems.length > 0) return splitItems;
    }
    return [`The provided document does not contain sufficient information to determine ${fieldName}.`];
  };

  const cleanOptionalArray = (val) => {
    if (Array.isArray(val) && val.length > 0) {
      const items = val.map((item) => String(item).trim()).filter(Boolean);
      if (items.length > 0) return items;
    }
    if (typeof val === 'string' && val.trim().length > 0) {
      const splitItems = val.split(/\n+|•|- /).map((s) => s.trim()).filter(Boolean);
      if (splitItems.length > 0) return splitItems;
    }
    return undefined;
  };

  const researchTitle = cleanOptionalString(data.researchTitle) || cleanOptionalString(paperMeta?.paperTitle);
  const datasetContext = cleanOptionalString(data.datasetContext);
  const conclusion = cleanOptionalString(data.conclusion);
  const futureScope = cleanOptionalArray(data.futureScope);

  return {
    ...(researchTitle ? { researchTitle } : {}),
    researchProblem: cleanString(data.researchProblem, 'research problem'),
    objective: cleanString(data.objective, 'objective'),
    methodology: cleanString(data.methodology, 'methodology'),
    ...(datasetContext ? { datasetContext } : {}),
    keyFindings: cleanArray(data.keyFindings, 'key findings'),
    ...(conclusion ? { conclusion } : {}),
    limitations: cleanArray(data.limitations, 'limitations'),
    ...(futureScope ? { futureScope } : {}),
  };
}

/**
 * Execute an external AI call with per-attempt AbortController timeout,
 * bounded exponential backoff + jitter, Retry-After support, and max total retry duration.
 */
async function executeWithRetry({ provider, model, fn, classifyError, options = {} }) {
  const { timeoutMs, maxRetries, retryBaseDelayMs, maxRetryDurationMs } = getReliabilityConfig(options);
  const maxAttempts = maxRetries + 1;
  const operationStart = Date.now();
  let lastClassifiedError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const attemptStart = Date.now();
    let timer = null;

    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const timeoutErr = new AIServiceError(
          `${capitalize(provider)} request timed out after ${timeoutMs}ms`,
          408,
          true,
          { code: 'AI_TIMEOUT', fallbackEligible: true }
        );
        controller.abort(timeoutErr);
        reject(timeoutErr);
      }, timeoutMs);
    });

    try {
      const result = await Promise.race([
        fn({ signal: controller.signal, timeoutMs, attempt }),
        timeoutPromise,
      ]);

      logTelemetry({
        provider,
        model,
        attempt,
        maxAttempts,
        durationMs: Date.now() - attemptStart,
        status: 'SUCCESS',
        finalStatus: 'COMPLETED',
      });
      return result;
    } catch (rawErr) {
      const durationMs = Date.now() - attemptStart;
      if (rawErr === undefined && lastClassifiedError) {
        throw lastClassifiedError;
      }
      const classified = classifyError(rawErr, model, timeoutMs);
      lastClassifiedError = classified;

      const elapsedRetryMs = Date.now() - operationStart;
      const canRetry =
        classified.isTransient &&
        attempt < maxAttempts &&
        elapsedRetryMs < maxRetryDurationMs;

      if (!canRetry) {
        logTelemetry({
          provider,
          model,
          attempt,
          maxAttempts,
          durationMs,
          errorCategory: classified.code || classified.name,
          status: classified.status || 502,
          finalStatus: 'FAILED',
        });
        throw classified;
      }

      const expDelay = retryBaseDelayMs * Math.pow(2, attempt - 1);
      const jitterFactor = 0.75 + Math.random() * 0.5;
      let delayMs = Math.round(expDelay * jitterFactor);

      if (classified.retryAfterMs && classified.retryAfterMs > delayMs) {
        delayMs = classified.retryAfterMs;
      }

      const remainingBudget = maxRetryDurationMs - elapsedRetryMs;
      if (delayMs > remainingBudget || remainingBudget <= 0) {
        logTelemetry({
          provider,
          model,
          attempt,
          maxAttempts,
          durationMs,
          errorCategory: `${classified.code || 'TRANSIENT'}_RETRY_BUDGET_EXCEEDED`,
          status: classified.status || 502,
          finalStatus: 'FAILED',
        });
        throw classified;
      }

      logTelemetry({
        provider,
        model,
        attempt,
        maxAttempts,
        durationMs,
        errorCategory: classified.code || classified.name,
        status: classified.status || 502,
        finalStatus: `RETRYING_IN_${delayMs}MS`,
      });

      await new Promise((resolve) => setTimeout(resolve, delayMs));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastClassifiedError;
}

function classifyGeminiError(err, model, timeoutMs) {
  if (!err) {
    return new AIServiceError('Gemini returned an empty response.', 502, false);
  }
  if (err instanceof AISchemaValidationError || err instanceof AIConfigurationError || err instanceof AIServiceError) {
    return err;
  }

  const errMsg = sanitizeErrorMessage(err.message || '');
  const errStatus = err.status || err.statusCode || err.response?.status;
  const isAbortOrTimeout =
    err.name === 'AbortError' ||
    err.code === 'AI_TIMEOUT' ||
    err.code === 'ECONNABORTED' ||
    err.code === 'ETIMEDOUT' ||
    errStatus === 408 ||
    errStatus === 504 ||
    errMsg.toLowerCase().includes('deadline_exceeded') ||
    errMsg.toLowerCase().includes('deadline expired') ||
    errMsg.toLowerCase().includes('timed out');

  if (isAbortOrTimeout) {
    return new AIServiceError(
      `Gemini request timed out after ${timeoutMs}ms (${errMsg || 'deadline exceeded'})`,
      errStatus === 504 ? 504 : 408,
      true,
      { code: 'AI_TIMEOUT', fallbackEligible: true }
    );
  }

  if (errStatus === 401 || errStatus === 403 || errMsg.includes('API_KEY_INVALID') || errMsg.includes('API key not valid')) {
    return new AIServiceError('Authentication failed with Gemini. Please verify your GEMINI_API_KEY.', 401, false, {
      code: 'AI_AUTH_ERROR',
      fallbackEligible: false,
    });
  }

  if (errStatus === 400) {
    return new AIServiceError(`Gemini rejected request: ${errMsg || 'Invalid request payload'}`, 400, false, {
      code: 'AI_BAD_REQUEST',
      fallbackEligible: false,
    });
  }

  if (
    errStatus === 404 ||
    (errMsg.includes('models/') && (errMsg.includes('not found') || errMsg.includes('no longer available') || errMsg.includes('not supported')))
  ) {
    return new AIServiceError(`Gemini model '${model}' is unavailable or not found.`, 404, false, {
      code: 'AI_MODEL_NOT_FOUND',
      fallbackEligible: false,
    });
  }

  const retryAfterMs = parseRetryAfterMs(err.response?.headers?.['retry-after'], errMsg);
  if (errStatus === 429 || errMsg.includes('RESOURCE_EXHAUSTED') || errMsg.toLowerCase().includes('quota') || errMsg.toLowerCase().includes('rate limit')) {
    const dailyExhausted = isPermanentQuotaExhausted(errMsg);
    return new AIServiceError(`Gemini quota or rate limit exceeded: ${errMsg}`, 429, !dailyExhausted, {
      code: dailyExhausted ? 'AI_QUOTA_EXHAUSTED' : 'AI_RATE_LIMIT',
      fallbackEligible: true,
      retryAfterMs,
    });
  }

  const isTransientHttp = (errStatus >= 500 && errStatus <= 504) || ['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND'].includes(err.code);
  if (isTransientHttp) {
    return new AIServiceError(`Gemini temporary service outage (${errStatus || err.code}): ${errMsg}`, errStatus || 503, true, {
      code: 'AI_UPSTREAM_TRANSIENT',
      fallbackEligible: true,
      retryAfterMs,
    });
  }

  return new AIServiceError(`Gemini service error: ${errMsg}`, errStatus || 502, false, {
    code: 'AI_SERVICE_ERROR',
    fallbackEligible: false,
  });
}

function classifyOpenAICompatibleError(err, providerLabel, model, timeoutMs) {
  if (!err) {
    return new AIServiceError(`${providerLabel} returned an unexpected empty error.`, 502, false);
  }
  if (err instanceof AISchemaValidationError || err instanceof AIConfigurationError || err instanceof AIServiceError) {
    return err;
  }

  const status = err.response?.status;
  const errorObj = err.response?.data?.error;
  const errorCode = errorObj?.code;
  const errorType = errorObj?.type;
  const errorMessage = sanitizeErrorMessage(typeof errorObj?.message === 'string' ? errorObj.message : err.message || '');

  if (status === 401 || status === 403) {
    return new AIServiceError(`Authentication failed with ${providerLabel}. Please verify your ${providerLabel.toUpperCase()}_API_KEY.`, 401, false, {
      code: 'AI_AUTH_ERROR',
      fallbackEligible: false,
    });
  }

  if (status === 400) {
    return new AIServiceError(`${providerLabel} rejected request: ${errorMessage || 'Invalid request payload sent to AI service.'}`, 400, false, {
      code: 'AI_BAD_REQUEST',
      fallbackEligible: false,
    });
  }

  if (status === 404) {
    return new AIServiceError(`${providerLabel} model '${model}' is unavailable or not found.`, 404, false, {
      code: 'AI_MODEL_NOT_FOUND',
      fallbackEligible: false,
    });
  }

  const retryAfterMs = parseRetryAfterMs(err.response?.headers?.['retry-after'], errorMessage);
  const dailyExhausted = isPermanentQuotaExhausted(errorMessage, errorCode, errorType);
  const isRateLimit =
    status === 429 ||
    errorCode === 'rate_limit_exceeded' ||
    errorType === 'rate_limit_exceeded' ||
    (errorMessage && (errorMessage.toLowerCase().includes('rate limit') || errorMessage.toLowerCase().includes('tpm') || errorMessage.toLowerCase().includes('rpm')));

  if (dailyExhausted) {
    return new AIServiceError(`${providerLabel} quota exceeded: ${errorMessage || 'Quota exhausted'}`, 429, false, {
      code: 'AI_QUOTA_EXHAUSTED',
      fallbackEligible: true,
    });
  }

  if (isRateLimit) {
    return new AIServiceError(`${providerLabel} rate limit exceeded: ${errorMessage || 'Please try again shortly.'}`, 429, true, {
      code: 'AI_RATE_LIMIT',
      fallbackEligible: true,
      retryAfterMs,
    });
  }

  const isNetworkTimeout =
    err.name === 'AbortError' ||
    err.code === 'AI_TIMEOUT' ||
    err.code === 'ECONNABORTED' ||
    err.code === 'ETIMEDOUT' ||
    errMsgIncludesTimeout(errorMessage);
  if (isNetworkTimeout) {
    return new AIServiceError(`${providerLabel} request timed out after ${timeoutMs}ms.`, 408, true, {
      code: 'AI_TIMEOUT',
      fallbackEligible: true,
    });
  }

  const isConnectionError = ['ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET'].includes(err.code);
  if (isConnectionError) {
    return new AIServiceError(`${providerLabel} service is unreachable. Please check network connectivity.`, 503, true, {
      code: 'AI_CONNECTION_ERROR',
      fallbackEligible: true,
    });
  }

  if (status >= 500 && status <= 504) {
    return new AIServiceError(`${providerLabel} temporary outage (${status}): ${errorMessage || 'Service temporarily unavailable.'}`, status, true, {
      code: 'AI_UPSTREAM_TRANSIENT',
      fallbackEligible: true,
      retryAfterMs,
    });
  }

  return new AIServiceError(`${providerLabel} service error: ${errorMessage || 'Unexpected error.'}`, status || 502, false, {
    code: 'AI_SERVICE_ERROR',
    fallbackEligible: false,
  });
}

function errMsgIncludesTimeout(msg = '') {
  return String(msg).toLowerCase().includes('timeout') || String(msg).toLowerCase().includes('timed out');
}

function parseJsonResponseText(content, providerLabel) {
  if (!content || typeof content !== 'string' || !content.trim()) {
    throw new AISchemaValidationError(`${providerLabel} returned empty completion content`);
  }
  const cleaned = content.trim().replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch (parseErr) {
    throw new AISchemaValidationError(`Failed to parse ${providerLabel} response as JSON: ${parseErr.message}`);
  }
}

/**
 * Execute content generation call to Google Gemini with explicit AbortController timeout
 * and SDK internal retries disabled (`attempts: 1`) so ResearchLens controls retries cleanly.
 */
async function callGemini(contents, systemInstruction, options = {}) {
  const apiKey = getProviderApiKey('gemini', options);
  if (isPlaceholderOrEmpty(apiKey)) {
    throw new AIConfigurationError('Gemini API key is not configured on the server. Please set GEMINI_API_KEY in server/.env or server environment.');
  }

  const model = getModelForProvider('gemini', options);

  return await executeWithRetry({
    provider: 'gemini',
    model,
    options,
    classifyError: classifyGeminiError,
    fn: async ({ signal, timeoutMs }) => {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          timeout: timeoutMs,
          retryOptions: { attempts: 1 },
        },
      });

      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction: systemInstruction || SYSTEM_PROMPT,
          responseMimeType: 'application/json',
          temperature: 0.1,
          abortSignal: signal,
        },
      });

      if (response === undefined || response === null) {
        throw new AISchemaValidationError('Gemini returned empty completion content');
      }

      const content = response.text;
      const parsed = parseJsonResponseText(content, 'Gemini');
      return {
        parsed,
        rawContent: content,
        model,
        usage: response.usageMetadata || null,
        provider: 'gemini',
      };
    },
  });
}

/**
 * Execute chat completion call to Groq with controlled timeout & retries.
 */
async function callGroq(messages, options = {}) {
  const apiKey = getProviderApiKey('groq', options);
  if (isPlaceholderOrEmpty(apiKey)) {
    throw new AIConfigurationError('Groq API key is not configured on the server. Please set GROQ_API_KEY in server/.env or server environment.');
  }

  const model = getModelForProvider('groq', options);
  const apiUrl = options.apiUrl || process.env.GROQ_API_URL || DEFAULT_CONFIG.groqApiUrl;

  return await executeWithRetry({
    provider: 'groq',
    model,
    options: {
      ...options,
      ...(options.timeoutMs === undefined && process.env.GROQ_TIMEOUT_MS ? { timeoutMs: Number(process.env.GROQ_TIMEOUT_MS) } : {}),
    },
    classifyError: (err, m, t) => classifyOpenAICompatibleError(err, 'Groq', m, t),
    fn: async ({ signal, timeoutMs }) => {
      const response = await axios.post(
        apiUrl,
        {
          model,
          messages,
          response_format: { type: 'json_object' },
          temperature: 0.1,
        },
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          timeout: timeoutMs,
          signal,
        }
      );

      const content = response?.data?.choices?.[0]?.message?.content;
      const parsed = parseJsonResponseText(content, 'Groq');
      return {
        parsed,
        rawContent: content,
        model: response.data?.model || model,
        usage: response.data?.usage || null,
        provider: 'groq',
      };
    },
  });
}

/**
 * Execute chat completion call to OpenAI with controlled timeout & retries.
 */
async function callOpenAI(messages, options = {}) {
  const apiKey = getProviderApiKey('openai', options);
  if (isPlaceholderOrEmpty(apiKey)) {
    throw new AIConfigurationError('OpenAI API key is not configured on the server. Please set OPENAI_API_KEY in server/.env or server environment.');
  }

  const model = getModelForProvider('openai', options);
  const apiUrl = options.apiUrl || process.env.OPENAI_API_URL || DEFAULT_CONFIG.openaiApiUrl;

  return await executeWithRetry({
    provider: 'openai',
    model,
    options: {
      ...options,
      ...(options.timeoutMs === undefined && process.env.OPENAI_TIMEOUT_MS ? { timeoutMs: Number(process.env.OPENAI_TIMEOUT_MS) } : {}),
    },
    classifyError: (err, m, t) => classifyOpenAICompatibleError(err, 'OpenAI', m, t),
    fn: async ({ signal, timeoutMs }) => {
      const response = await axios.post(
        apiUrl,
        {
          model,
          messages,
          response_format: { type: 'json_object' },
          temperature: 0.1,
        },
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          timeout: timeoutMs,
          signal,
        }
      );

      const content = response?.data?.choices?.[0]?.message?.content;
      const parsed = parseJsonResponseText(content, 'OpenAI');
      return {
        parsed,
        rawContent: content,
        model: response.data?.model || model,
        usage: response.data?.usage || null,
        provider: 'openai',
      };
    },
  });
}

async function invokeProviderJson(targetProvider, { prompt, systemInstruction }, options = {}) {
  const exported = module.exports || {};
  if (targetProvider === 'gemini') {
    const fn = typeof exported.callGemini === 'function' ? exported.callGemini : callGemini;
    return await fn(prompt, systemInstruction, options);
  }
  const messages = [
    { role: 'system', content: systemInstruction || SYSTEM_PROMPT },
    { role: 'user', content: prompt },
  ];
  if (targetProvider === 'groq') {
    const fn = typeof exported.callGroq === 'function' ? exported.callGroq : callGroq;
    return await fn(messages, options);
  }
  if (targetProvider === 'openai') {
    const fn = typeof exported.callOpenAI === 'function' ? exported.callOpenAI : callOpenAI;
    return await fn(messages, options);
  }
  throw new AIConfigurationError(`Unsupported AI provider: '${targetProvider}'. Supported providers are 'groq', 'gemini', and 'openai'.`);
}

/**
 * Generic JSON completion with configurable primary -> fallback provider routing.
 * Used across Summary, Research Gap Analysis, and Recommendations.
 */
async function generateJsonWithAI({ prompt, systemInstruction }, options = {}) {
  const exported = module.exports || {};
  const activeProviderFn = typeof exported.getActiveProvider === 'function' ? exported.getActiveProvider : getActiveProvider;
  const fallbackProviderFn = typeof exported.getFallbackProvider === 'function' ? exported.getFallbackProvider : getFallbackProvider;
  const primaryProvider = (options.provider || activeProviderFn()).toLowerCase().trim();
  if (!['gemini', 'groq', 'openai'].includes(primaryProvider)) {
    throw new AIConfigurationError(`Unsupported AI provider: '${primaryProvider}'. Supported providers are 'groq', 'gemini', and 'openai'.`);
  }

  try {
    const res = await invokeProviderJson(primaryProvider, { prompt, systemInstruction }, options);
    return {
      ...res,
      provider: primaryProvider,
      primaryProvider,
      fallbackUsed: false,
      fallbackReason: null,
    };
  } catch (primaryErr) {
    if (
      primaryErr instanceof AIConfigurationError ||
      primaryErr instanceof AIValidationError ||
      primaryErr instanceof AISchemaValidationError
    ) {
      throw primaryErr;
    }

    const fallbackProvider = fallbackProviderFn(primaryProvider, options);
    const isFallbackEligible = Boolean(primaryErr?.fallbackEligible || primaryErr?.isTransient || primaryErr?.status === 429);

    if (!fallbackProvider || !isFallbackEligible) {
      throw primaryErr;
    }

    const fallbackModel = options.fallbackModel || getModelForProvider(fallbackProvider);
    const safeReason = sanitizeErrorMessage(primaryErr.message);
    console.warn(
      `[AI Service] Primary provider (${capitalize(primaryProvider)}) encountered ${primaryErr.code || primaryErr.status}: ${safeReason}. Routing fallback to ${capitalize(fallbackProvider)} (${fallbackModel}).`
    );

    try {
      const fallbackOptions = {
        ...options,
        model: fallbackModel,
        ...(options.fallbackApiKey ? { apiKey: options.fallbackApiKey } : { apiKey: undefined }),
      };
      const fallbackResult = await invokeProviderJson(fallbackProvider, { prompt, systemInstruction }, fallbackOptions);

      return {
        ...fallbackResult,
        provider: fallbackProvider,
        primaryProvider,
        fallbackUsed: true,
        fallbackReason: safeReason,
      };
    } catch (fallbackErr) {
      throw new AIServiceError(
        `Primary provider (${capitalize(primaryProvider)}) failed with: ${safeReason}. Fallback provider (${capitalize(fallbackProvider)}) also failed: ${sanitizeErrorMessage(fallbackErr.message)}`,
        fallbackErr.status || primaryErr.status || 502,
        false,
        { code: fallbackErr.code || primaryErr.code || 'AI_FALLBACK_FAILED' }
      );
    }
  }
}

/**
 * Executes a single-pass or multi-pass summary using a specific provider (internal helper).
 */
async function executeSingleProviderSummary(targetProvider, cleanText, chunks, isShortText, options = {}) {
  const runPass = async (prompt, sysInstruction) =>
    invokeProviderJson(targetProvider, { prompt, systemInstruction: sysInstruction }, options);

  if (chunks.length === 1) {
    const titlePrefix = options.paperTitle ? `PAPER TITLE: ${options.paperTitle}\n\n` : '';
    const userPrompt = isShortText
      ? `${titlePrefix}The following text is brief or an excerpt from a research paper. Summarize ONLY what is explicitly supported by the text below. For fields without sufficient evidence, state: "The provided document does not contain sufficient information to determine the [field name]."\n\nDOCUMENT TEXT:\n"""\n${cleanText}\n"""`
      : `${titlePrefix}Analyze the following academic research paper text and extract the required structured summary:\n\nDOCUMENT TEXT:\n"""\n${cleanText}\n"""`;

    const result = await runPass(userPrompt, SYSTEM_PROMPT);
    const validated = validateStructuredSummary(result.parsed, { paperTitle: options.paperTitle });

    return {
      structuredSummary: {
        ...validated,
        model: result.model,
        provider: targetProvider,
        generatedAt: new Date(),
      },
      usage: result.usage,
      tokenUsage: normalizeTokenUsage(result.usage),
      chunksProcessed: 1,
      provider: targetProvider,
    };
  }

  const chunkSummaries = [];
  const chunkUsages = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunkPrompt = `Extract findings, problems, methodology, dataset/study context, conclusions, limitations, and future scope from this chunk:\n\n"""\n${chunks[i]}\n"""`;
    const chunkSys = `You are extracting partial structured research observations from Chunk ${i + 1} of ${chunks.length} of a long academic paper. Output raw JSON matching the required schema with facts from this chunk only.`;

    const chunkResult = await runPass(chunkPrompt, chunkSys);
    chunkSummaries.push(chunkResult.parsed);
    if (chunkResult.usage) chunkUsages.push(chunkResult.usage);
  }

  const titlePrefix = options.paperTitle ? `PAPER TITLE: ${options.paperTitle}\n\n` : '';
  const consolidationPrompt = `${titlePrefix}Below are structured observations extracted from across all ${chunks.length} chunks of a long research paper:

${JSON.stringify(chunkSummaries, null, 2)}

Synthesize these observations into a single, cohesive, non-redundant structured summary according to the required schema. Ensure all key empirical findings, methodology details, dataset context, conclusions, limitations, and future directions discovered across all chunks are preserved in the final JSON.`;

  const finalResult = await runPass(consolidationPrompt, SYSTEM_PROMPT);
  const validated = validateStructuredSummary(finalResult.parsed, { paperTitle: options.paperTitle });
  if (finalResult.usage) chunkUsages.push(finalResult.usage);

  return {
    structuredSummary: {
      ...validated,
      model: finalResult.model,
      provider: targetProvider,
      generatedAt: new Date(),
    },
    usage: finalResult.usage,
    tokenUsage: mergeTokenUsage(chunkUsages),
    chunksProcessed: chunks.length,
    provider: targetProvider,
  };
}

/**
 * Generate a validated structured summary from paper text with bidirectional fallback.
 */
async function generateStructuredSummary(text, options = {}) {
  if (!text || typeof text !== 'string' || !text.trim()) {
    throw new AIValidationError('The paper does not contain any extractable text to summarize.');
  }

  const exported = module.exports || {};
  const activeProviderFn = typeof exported.getActiveProvider === 'function' ? exported.getActiveProvider : getActiveProvider;
  const fallbackProviderFn = typeof exported.getFallbackProvider === 'function' ? exported.getFallbackProvider : getFallbackProvider;

  const cleanText = text.replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
  const provider = (options.provider || activeProviderFn()).toLowerCase().trim();
  const maxChunkChars = options.maxChunkChars || DEFAULT_CONFIG.maxChunkChars;
  const isShortText = cleanText.length < 500;
  const chunks = chunkText(cleanText, maxChunkChars, options.chunkOverlapChars);

  if (!['groq', 'gemini', 'openai'].includes(provider)) {
    throw new AIConfigurationError(`Unsupported AI provider: '${provider}'. Supported providers are 'groq', 'gemini', and 'openai'.`);
  }

  try {
    const primaryRes = await executeSingleProviderSummary(provider, cleanText, chunks, isShortText, options);
    return {
      ...primaryRes,
      fallbackUsed: false,
      primaryProvider: provider,
      fallbackReason: null,
    };
  } catch (primaryErr) {
    if (
      primaryErr instanceof AIConfigurationError ||
      primaryErr instanceof AIValidationError ||
      primaryErr instanceof AISchemaValidationError
    ) {
      throw primaryErr;
    }

    const fallbackProvider = fallbackProviderFn(provider, options);
    const isFallbackEligible = Boolean(primaryErr?.fallbackEligible || primaryErr?.isTransient || primaryErr?.status === 429);

    if (!fallbackProvider || !isFallbackEligible) {
      throw primaryErr;
    }

    const fallbackModel = options.fallbackModel || getModelForProvider(fallbackProvider);
    const safeReason = sanitizeErrorMessage(primaryErr.message);
    console.warn(
      `[AI Service] ${capitalize(provider)} primary provider encountered failure (${primaryErr.status || primaryErr.code || primaryErr.name}: ${safeReason}). Routing fallback to ${capitalize(fallbackProvider)} (${fallbackModel}).`
    );

    try {
      const fallbackOptions = {
        ...options,
        model: fallbackModel,
        ...(options.fallbackApiKey ? { apiKey: options.fallbackApiKey } : { apiKey: undefined }),
      };
      const fallbackResult = await executeSingleProviderSummary(
        fallbackProvider,
        cleanText,
        chunks,
        isShortText,
        fallbackOptions
      );

      return {
        ...fallbackResult,
        fallbackUsed: true,
        primaryProvider: provider,
        fallbackReason: safeReason,
      };
    } catch (fallbackErr) {
      throw new AIServiceError(
        `Primary provider (${capitalize(provider)}) failed with: ${safeReason}. Fallback provider (${capitalize(fallbackProvider)}) also failed: ${sanitizeErrorMessage(fallbackErr.message)}`,
        fallbackErr.status || primaryErr.status || 502,
        false,
        { code: fallbackErr.code || primaryErr.code || 'AI_FALLBACK_FAILED' }
      );
    }
  }
}

module.exports = {
  generateStructuredSummary,
  generateJsonWithAI,
  validateStructuredSummary,
  validateConfiguration,
  chunkText,
  callGemini,
  callGroq,
  callOpenAI,
  getActiveProvider,
  getActiveModel,
  getSummaryProvider,
  getSummaryModel,
  getSummaryFallbackProvider,
  isSummaryConfigured,
  normalizeTokenUsage,
  getModelForProvider,
  getFallbackProvider,
  getReliabilityConfig,
  isConfigured,
  sanitizeErrorMessage,
  AIConfigurationError,
  AIValidationError,
  AISchemaValidationError,
  AIServiceError,
  DEFAULT_CONFIG,
};
