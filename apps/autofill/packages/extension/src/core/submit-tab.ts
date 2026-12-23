import type { BackgroundResult, PageCommand, SubmitResult } from '@applier/protocol';
import { isConfirmation } from '../adapters';

const POLL_MS = 300;
const ARRIVE_MS = 15_000;

export interface SubmitTabDeps {
  token: string;
  /** Asks the tab's page once. Undefined or a rejection: the page went away before it answered. */
  send(message: PageCommand): Promise<BackgroundResult<SubmitResult> | undefined>;
  /** The tab's current address. */
  address(): Promise<string>;
  /** Is a picture or audio challenge open in the tab? */
  challengeOpen(): Promise<boolean>;
  sleep(ms: number): Promise<void>;
}

/**
 * Presses Submit in a tab and finds out what came of it. The message goes out exactly ONCE: on a
 * site that answers with a new page (Lever) the pressed page dies without a reply, and asking
 * again would be a second press. From then on only the tab's address is read.
 */
export async function submitInTab(deps: SubmitTabDeps): Promise<SubmitResult> {
  const from = await deps.address();
  const reply = await deps.send({ type: 'page-submit', token: deps.token }).catch(() => undefined);
  if (reply && !reply.ok) throw new Error(reply.error);
  if (reply && reply.data.signal !== 'none') return reply.data;

  let now: string | null = from;
  for (let waited = 0; waited <= (reply ? 0 : ARRIVE_MS); waited += POLL_MS) {
    now = await deps.address().catch(() => null);
    if (now === null) break;
    if (isConfirmation(from, now)) return { submitted: true, signal: 'confirmation-page' };
    await deps.sleep(POLL_MS);
  }
  if (await deps.challengeOpen().catch(() => false)) {
    return {
      submitted: false,
      signal: 'challenge',
      note: 'Pressed, and the captcha opened a challenge. It is for the person: once solved in the tab, the site goes on by itself.',
    };
  }
  if (reply) return reply.data;
  // The path only: an address can carry a token in its query.
  return {
    submitted: false,
    signal: 'none',
    note: `Pressed, and ${now === null ? 'the tab is gone' : `the page answered with ${new URL(now).pathname}, not a known confirmation`}. It MAY have been sent: look at the tab, do not press again.`,
  };
}
