/** The shapes of the candidate's data/ files, as the apply scripts read them. */

export interface QaEntry {
  id: string;
  question: string;
  /** What the agent reads: the fact with its how-and-when. */
  answer: string;
  /** What a form box receives; null = never typed, only the agent decides. */
  value?: string | null;
  /** What to look for in a list when that differs from `answer`. */
  pick?: string;
  aliases?: string[];
  tags?: string[];
  kind?: string;
  canonicalTopic?: string;
  source?: string;
  createdAt?: string;
  lastUsed?: string;
  timesUsed?: number;
}

export interface SalaryStrategy {
  baseline: number;
  floor: number;
  premium?: { quote?: number };
  rounding?: {
    hourlyPln?: number;
    hourlyForeign?: number;
    annualForeign?: number;
    monthlyPln?: number;
    monthlyForeign?: number;
  };
}

export interface Profile {
  qa: QaEntry[];
  personal?: Partial<Record<"fullName" | "firstName" | "lastName" | "email" | "phone" | "currentCity" | "currentCountry", string>>;
  links?: Partial<Record<"linkedin" | "github" | "portfolio", string>>;
  languages?: { language?: string; cefr?: string; level?: string }[];
  eeo?: { policy?: string };
  compensation?: {
    defaultCurrency?: string;
    strategy?: SalaryStrategy;
    derivation?: {
      hoursPerMonth?: number;
      contractForm?: { uopGrossFactor?: number };
      currency?: { lastRates?: Record<string, number>; lastChecked?: string; rateSource?: string };
    };
  };
}

/** One field of a form, as browser/extract-form.js or the autofill extension reports it. */
export interface FormField {
  kind: string;
  label?: string | undefined;
  key?: string | undefined;
  required?: boolean | undefined;
  options?: (string | { label: string })[] | undefined;
  optionsHidden?: boolean | undefined;
}
