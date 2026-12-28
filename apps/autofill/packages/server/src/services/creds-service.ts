import type {
  CredsCheckRequest,
  CredsCheckResponse,
  CredsDraftRequest,
  CredsDraftResponse,
  CredsRevealResponse,
  CredsSaveRequest,
  CredsSaveResponse,
  LoginSummary,
} from '@applier/protocol';

/** Where credentials.json is. Injected in tests so they never touch a real data repo. */
export type CredsFile = () => Promise<string>;

export const dataRepoCredsFile: CredsFile = async () => {
  const { dataPath } = await import('@job-search/lib/data-dir.mts');
  return dataPath('credentials.json');
};

/** The login a new account is made with: the profile's own e-mail. */
export type LoginSource = () => Promise<string | null>;

export const profileEmail: LoginSource = async () => {
  const { loadProfile } = await import('@job-search/lib/qa-match.mts');
  return loadProfile().personal?.email ?? null;
};

/**
 * The password manager's brain. Every method takes the ORIGIN the browser reported for
 * the requesting page — the page itself never names a host — and the store only ever
 * returns a password for an entry whose domain fits that origin.
 */
export class CredsService {
  constructor(
    private readonly file: CredsFile = dataRepoCredsFile,
    private readonly login: LoginSource = profileEmail,
  ) {}

  /** The same store the `credentials.mjs` CLI uses. */
  private store = () => import('@job-search/lib/credentials-store.mts');

  async match(origin: string): Promise<LoginSummary[]> {
    return (await this.store()).findMatches(await this.file(), origin);
  }

  async reveal(origin: string, id: string): Promise<CredsRevealResponse | null> {
    return (await this.store()).reveal(await this.file(), origin, id);
  }

  async save(origin: string, req: CredsSaveRequest): Promise<CredsSaveResponse> {
    return (await this.store()).saveLogin(await this.file(), { origin, ...req });
  }

  async draft(origin: string, req: CredsDraftRequest): Promise<CredsDraftResponse> {
    const login = await this.login();
    if (!login) throw new Error('profile.json has no personal.email to sign up with');
    return (await this.store()).draftAccount(await this.file(), { origin, login, ...req });
  }

  async check(origin: string, req: CredsCheckRequest): Promise<CredsCheckResponse> {
    return { state: (await this.store()).checkLogin(await this.file(), { origin, ...req }) };
  }

  async verify(origin: string, id: string): Promise<boolean> {
    return (await this.store()).markVerified(await this.file(), origin, id);
  }

  async remove(origin: string, id: string): Promise<boolean> {
    return (await this.store()).removeEntry(await this.file(), origin, id);
  }
}
