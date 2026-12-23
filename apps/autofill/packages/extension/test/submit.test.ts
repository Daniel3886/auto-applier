import type { SubmitResult } from '@applier/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isConfirmation, type SiteAdapter } from '../src/adapters';
import { greenhouse } from '../src/adapters/greenhouse';
import { lever } from '../src/adapters/lever';
import { pageFill, pageRead, pageSubmit } from '../src/core/page-commands';
import { submitInTab } from '../src/core/submit-tab';
import { fakeBackend, fixture, when } from './helpers';

const instantly = async () => {};
const LEVER = 'https://jobs.lever.co/acme/0b3f6f7e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/apply';
const GREENHOUSE = 'https://job-boards.greenhouse.io/acme/jobs/123';

describe('isConfirmation', () => {
  it.each([
    [LEVER, LEVER.replace('/apply', '/thanks'), true],
    [LEVER, LEVER, false],
    [LEVER, 'https://evil.example/thanks', false],
    [GREENHOUSE, `${GREENHOUSE}/confirmation`, true],
    [
      'https://job-boards.eu.greenhouse.io/embed/job_app?token=1',
      'https://job-boards.eu.greenhouse.io/embed/job_app/confirmation?token=1',
      true,
    ],
    [GREENHOUSE, 'https://job-boards.greenhouse.io/acme', false],
    ['https://justjoin.it/job-offer/x', 'https://justjoin.it/thanks', false],
  ])('%s -> %s: %s', (form, now, expected) => {
    expect(isConfirmation(form, now)).toBe(expected);
  });
});

describe('pageSubmit on Greenhouse and Lever', () => {
  const rules = [when(/email/i, () => ({ action: 'set' as const, value: 'a@example.invalid' }))];
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  async function filled(adapter: SiteAdapter, page: string) {
    document.body.innerHTML = fixture(page);
    const deps = {
      adapter: { ...adapter, submitWaitMs: 1_000 },
      backend: fakeBackend(rules),
      doc: document,
      sleep: instantly,
    };
    const { token } = await pageFill(deps, { openForm: false });
    const form = document.querySelector('form') as HTMLFormElement;
    form.addEventListener('submit', (e) => e.preventDefault());
    return { deps, form, token: token ?? '' };
  }

  it('Lever: presses the visible button, never the hidden one that skips the captcha', async () => {
    const { deps, token } = await filled(lever, 'lever.html');
    const hidden = vi.fn();
    const visible = vi.fn();
    document.getElementById('hcaptchaSubmitBtn')?.addEventListener('click', hidden);
    document.getElementById('btn-submit')?.addEventListener('click', visible);
    await pageSubmit(deps, token);
    expect(visible).toHaveBeenCalledOnce();
    expect(hidden).not.toHaveBeenCalled();
  });

  it('a form that vanishes without the confirmation address is not called sent', async () => {
    const { deps, form, token } = await filled(greenhouse, 'greenhouse.html');
    form.addEventListener('submit', () => {
      document.body.innerHTML = '<h1>503 Service Unavailable</h1>';
    });
    expect(await pageSubmit(deps, token)).toMatchObject({ submitted: false, signal: 'none' });
  });

  it('Greenhouse: says the site is waiting for an e-mailed code', async () => {
    const { deps, form, token } = await filled(greenhouse, 'greenhouse.html');
    form.addEventListener('submit', () => {
      form.insertAdjacentHTML('beforeend', '<p>Enter the 8-character security code we sent</p>');
    });
    expect(await pageSubmit(deps, token)).toMatchObject({ submitted: false, signal: 'code' });
  });

  it('names the questions the site marked as wrong', async () => {
    const { deps, form, token } = await filled(greenhouse, 'greenhouse.html');
    form.addEventListener('submit', () =>
      document.getElementById('last_name')?.setAttribute('aria-invalid', 'true'),
    );
    const out = await pageSubmit(deps, token);
    expect(out).toMatchObject({ submitted: false, signal: 'none' });
    expect(out.note).toContain('Last Name');
  });

  it('a refill after a hand-typed answer hands back a token that submits', async () => {
    const { deps, token } = await filled(greenhouse, 'greenhouse.html');
    const again = await pageFill(deps, { openForm: false });
    expect(again.filled).toBe(0);
    expect(again.token).toBeTruthy();
    await expect(pageSubmit(deps, token)).rejects.toThrow(/fill/i);
    expect(await pageSubmit(deps, again.token ?? '')).toMatchObject({ signal: 'none' });
  });

  it('a refill after a press that may have gone out hands back no token', async () => {
    const { deps, token } = await filled(greenhouse, 'greenhouse.html');
    await pageSubmit(deps, token);
    expect((await pageFill(deps, { openForm: false })).token).toBeUndefined();
  });

  it('a refill after the site marked a question does', async () => {
    const { deps, form, token } = await filled(greenhouse, 'greenhouse.html');
    form.addEventListener('submit', () =>
      document.getElementById('last_name')?.setAttribute('aria-invalid', 'true'),
    );
    await pageSubmit(deps, token);
    expect((await pageFill(deps, { openForm: false })).token).toBeTruthy();
  });

  it('refuses a button the site has switched off', async () => {
    const { deps, token } = await filled(greenhouse, 'greenhouse.html');
    document.querySelector('[type=submit]')?.setAttribute('aria-disabled', 'true');
    await expect(pageSubmit(deps, token)).rejects.toThrow(/disabled/);
  });

  it('reads the answer a react-select shows, not its empty search box', async () => {
    const { deps } = await filled(greenhouse, 'greenhouse.html');
    document
      .getElementById('question_1')
      ?.closest('.select__value-container')
      ?.insertAdjacentHTML('afterbegin', '<div class="select__single-value">Yes</div>');
    const form = await pageRead(deps);
    expect(form.find((f) => /authorized/.test(f.label))?.value).toBe('Yes');
    expect(form.find((f) => /hear about/.test(f.label))?.value).toBe('');
  });
});

describe('submitInTab', () => {
  const none: SubmitResult = { submitted: false, signal: 'none', note: 'nothing' };
  const run = (over: Partial<Parameters<typeof submitInTab>[0]>) =>
    submitInTab({
      token: 't',
      send: async () => ({ ok: true, data: none }),
      address: async () => LEVER,
      challengeOpen: async () => false,
      sleep: instantly,
      ...over,
    });

  it('a page that navigates away is asked once, and judged by where the tab lands', async () => {
    const send = vi.fn().mockRejectedValue(new Error('message channel closed'));
    let polls = 0;
    const address = async () => (++polls > 5 ? LEVER.replace('/apply', '/thanks') : LEVER);
    expect(await run({ send, address })).toEqual({ submitted: true, signal: 'confirmation-page' });
    expect(send).toHaveBeenCalledOnce();
  });

  it('an unknown page after the press is "maybe sent", with no query string repeated', async () => {
    const send = vi.fn().mockRejectedValue(new Error('gone'));
    let polls = 0;
    const address = async () => (++polls > 1 ? 'https://jobs.lever.co/error?secret=1' : LEVER);
    const out = await run({ send, address });
    expect(out).toMatchObject({ submitted: false, signal: 'none' });
    expect(out.note).toMatch(/\/error.*MAY have been sent/);
    expect(out.note).not.toContain('secret');
    expect(send).toHaveBeenCalledOnce();
  });

  it('a tab closed after the press is "maybe sent", not a refusal', async () => {
    let polls = 0;
    const address = async () => {
      if (++polls > 1) throw new Error('No tab with id');
      return LEVER;
    };
    const out = await run({ send: vi.fn().mockRejectedValue(new Error('gone')), address });
    expect(out.note).toMatch(/tab is gone.*MAY have been sent/);
  });

  it('a challenge that opens after the press is reported as pressed', async () => {
    expect(await run({ challengeOpen: async () => true })).toMatchObject({
      submitted: false,
      signal: 'challenge',
    });
  });

  it('a refusal by the page stays an error', async () => {
    const send = async () => ({ ok: false as const, error: 'The form is not valid yet' });
    await expect(run({ send })).rejects.toThrow('not valid');
  });
});
