// The fallback chat model: a small Workers AI model on its own allowance, kept apart from Wolf in both directions.
// It has its own per-key daily request count, its own neuron budget and its own per-minute limit, and its calls never
// count in the shared totals (DAILY_LIMIT, DAILY_NEURONS) that Wolf uses. Offered only when both vars are set (wrangler.toml).
export interface FallbackEnv { FALLBACK_MODEL?: string; FALLBACK_BASE_MODEL?: string; FALLBACK_DAILY_LIMIT?: string; FALLBACK_DAILY_NEURONS?: string }
export interface FallbackConfig { publicModel: string; baseModel: string; dailyLimit: number; dailyNeurons: number }

/** The fallback's settings, or undefined when it is not offered. `FALLBACK_DAILY_LIMIT` is requests per key per UTC day (default 300);
 *  `FALLBACK_DAILY_NEURONS` is the neuron budget for all keys per UTC day (default 2000). */
export function fallbackConfig(env: FallbackEnv): FallbackConfig | undefined {
  const publicModel = env.FALLBACK_MODEL?.trim();
  const baseModel = env.FALLBACK_BASE_MODEL?.trim();
  if (!publicModel || !baseModel) return undefined;
  return { publicModel, baseModel, dailyLimit: Number(env.FALLBACK_DAILY_LIMIT) || 300, dailyNeurons: Number(env.FALLBACK_DAILY_NEURONS) || 2000 };
}
