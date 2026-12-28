// The one seam between this package and the agent-side scripts in
// lib/. Everything that decides "what is the right answer for this field"
// stays in resolve-fields.mts / qa-match.mts / field-labels.mts, so a question
// never resolves differently depending on whether the agent or the extension
// asked it. Nothing here re-implements any of that.
import type { FieldDescriptor } from '@applier/protocol';
import type { ApplyConfig } from '@job-search/lib/field-labels.mts';
import type { Profile } from '@job-search/lib/profile.mts';
import type { ClassifyResult } from '@job-search/lib/resolve-fields.mts';

export type { ClassifyResult };

export type AgentConfig = ApplyConfig;

/** Profile + vocabulary are re-read on every call: a qa[] entry added a minute ago must apply now. */
export interface Resolver {
  classify(field: FieldDescriptor): Promise<ClassifyResult>;
  loadConfig(): Promise<AgentConfig>;
}

/**
 * A city box that offers suggestions as you type ("Warsaw" -> Warsaw, Poland / Warsaw, Indiana /
 * Warsaw, New York …) cannot be answered with the bare city: it is ambiguous, and the extension
 * rightly refuses to guess. The profile knows the country, so the answer carries it. A box that
 * lists its options up front, or any other field, is left as the resolver answered.
 */
export function withCountryForSuggestions(
  field: FieldDescriptor,
  result: ClassifyResult,
  profile: Profile,
): ClassifyResult {
  const { currentCity, currentCountry } = profile.personal ?? {};
  const isSuggestBox = field.kind === 'combobox' && field.optionsHidden === true;
  if (!isSuggestBox || result.status !== 'resolved' || !currentCity || !currentCountry) {
    return result;
  }
  return typeof result.value === 'string' && result.value.trim() === currentCity
    ? { ...result, value: `${currentCity}, ${currentCountry}` }
    : result;
}

export function createLegacyResolver(): Resolver {
  return {
    async classify(field) {
      const [{ classify }, { loadProfile }, { buildVocabulary }] = await Promise.all([
        import('@job-search/lib/resolve-fields.mts'),
        import('@job-search/lib/qa-match.mts'),
        import('@job-search/lib/field-labels.mts'),
      ]);
      const profile = loadProfile();
      return withCountryForSuggestions(
        field,
        classify(field, profile, buildVocabulary(profile)),
        profile,
      );
    },
    async loadConfig() {
      const { loadConfig } = await import('@job-search/lib/field-labels.mts');
      return loadConfig();
    },
  };
}
