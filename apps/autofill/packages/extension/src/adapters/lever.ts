import { clean } from '../core/text';
import { withPath } from './form-url';
import type { SiteAdapter } from './types';

const HOST = /^jobs(\.eu)?\.lever\.co$/;

/**
 * Lever (jobs.lever.co/<company>/<id>/apply) — plain named inputs (`name`, `email`, `phone`,
 * `org`, `urls[LinkedIn]`, `cards[<id>][field0]`), a hidden `resume` file input and an invisible
 * hCaptcha that runs when Submit is pressed. Each question sits in a <label> that ALSO wraps its
 * field, so the generic label would glue a select's option texts onto the question.
 */
export const lever: SiteAdapter = {
  id: 'lever',
  matchPatterns: ['https://jobs.lever.co/*', 'https://jobs.eu.lever.co/*'],
  matches: (url) => HOST.test(url.hostname) && /\/apply\/?$/.test(url.pathname),
  formUrl: (posting) =>
    HOST.test(posting.hostname) && /^\/[^/]+\/[0-9a-f-]{36}\/?$/.test(posting.pathname)
      ? withPath(posting, 'apply')
      : null,
  scope: (doc) =>
    doc.querySelector('#application-form') ?? doc.querySelector('form:has(input[name="email"])'),
  // Take only the question's own text, and keep the required mark in a form the planner reads.
  label: (el) => {
    const title = el.closest('.application-question')?.querySelector('.application-label');
    if (!title) return undefined;
    const text = clean(title.textContent).replace(/\s*✱\s*$/, '');
    return title.querySelector('.required') ? `${text} *` : text;
  },
  // Not the form's first submit button: that one is hidden and skips the hCaptcha.
  submitButton: (root) => root.querySelector<HTMLElement>('#btn-submit, [data-qa="btn-submit"]'),
  confirmationUrl: (url) => HOST.test(url.hostname) && /\/thanks\/?$/.test(url.pathname),
  submitWaitMs: 20_000,
  neverTick: /talent (pool|community)|future (opportunit|role|position)/i,
};
