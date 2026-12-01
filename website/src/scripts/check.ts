// The checker page: reads ?url=, asks /api/check, and shows the report.
// Everything that comes from the checked site goes in as text (never as
// HTML), since it's someone else's content.
import type { CheckReport, Status } from 'kutip/check';

type Answer = { report: CheckReport; checkedAt: string; cached: boolean } | { error: { code: string; message: string } };

const SAID: Record<Status, string> = { pass: 'good', warn: 'worth a look', fail: 'missing', info: 'optional' };

/** A tiny element builder: text children are set as text, never parsed. */
function h(tag: string, attrs: Record<string, string> = {}, ...children: (Node | string | null | undefined | false)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const child of children) if (child) el.append(child);
  return el;
}

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

function copyButton(label: string, text: () => string): HTMLElement {
  const button = h('button', { class: 'quiet', type: 'button' }, label);
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text());
      button.textContent = 'Copied';
      setTimeout(() => (button.textContent = label), 1400);
    } catch {}
  });
  return button;
}

function renderReport({ report }: Extract<Answer, { report: CheckReport }>): HTMLElement {
  const fixes = report.items.flatMap((item) => item.fixes.map((text) => ({ item, text })));
  fixes.sort((a, b) => (a.item.status === 'fail' ? 0 : 1) - (b.item.status === 'fail' ? 0 : 1));
  const failing = report.items.some((i) => i.status === 'fail');
  const verdict = fixes.length === 0 ? 'All good' : `${fixes.length} to fix`;

  return h(
    'article',
    { class: 'report' },
    h(
      'header',
      { class: 'top' },
      h('h2', { class: 'title', tabindex: '-1' }, host(report.finalUrl)),
      h('p', { class: `verdict ${fixes.length === 0 ? 'pass' : failing ? 'fail' : 'warn'}` }, verdict),
      copyButton('Copy link', () => location.href),
    ),
    h(
      'ol',
      { class: 'rows' },
      ...report.items.map((item) =>
        h(
          'li',
          { class: item.status },
          h('i', { 'aria-hidden': 'true' }),
          h('strong', {}, item.label),
          h('span', {}, item.summary),
          h('span', { class: 'visually-hidden' }, `: ${SAID[item.status]}`),
        ),
      ),
    ),
    fixes.length
      ? h(
          'section',
          { class: 'fixes' },
          h('p', { class: 'label' }, 'To fix'),
          h('ol', {}, ...fixes.map((f) => h('li', { class: f.item.status }, h('strong', {}, f.item.label), ' ', f.text))),
        )
      : null,
    h(
      'p',
      { class: 'cta' },
      h('span', {}, fixes.length ? 'Kutip writes most of this for you.' : 'Keep it that way with Kutip.'),
      copyButton('npm i kutip', () => 'npm i kutip'),
      h('a', { href: '/docs' }, 'Docs →'),
    ),
  );
}

function renderError(message: string): HTMLElement {
  return h('div', { class: 'error', role: 'alert' }, h('p', { tabindex: '-1' }, message));
}

function renderLoading(target: string): HTMLElement {
  return h(
    'div',
    { class: 'report loading', 'aria-busy': 'true' },
    h('header', { class: 'top' }, h('h2', { class: 'title' }, target), h('p', { class: 'verdict' }, 'Reading…')),
    h('ol', { class: 'rows', 'aria-hidden': 'true' }, ...['Page', 'JSON-LD', 'llms.txt', 'llms-full.txt', 'Sitemap', 'robots.txt'].map((name) => h('li', {}, h('i'), h('strong', {}, name), h('span', { class: 'bar' })))),
  );
}

async function run(target: string, out: HTMLElement) {
  out.replaceChildren(renderLoading(target.replace(/^https?:\/\//, '').replace(/\/$/, '')));
  document.title = `${target} · Kutip`;
  try {
    const response = await fetch(`/api/check?url=${encodeURIComponent(target)}`, { headers: { accept: 'application/json' } });
    const answer = (await response.json()) as Answer;
    out.replaceChildren('error' in answer ? renderError(answer.error.message) : renderReport(answer));
    if (!('error' in answer)) document.title = `${host(answer.report.finalUrl)} · Kutip`;
  } catch {
    out.replaceChildren(renderError('The checker couldn’t be reached. Try again in a moment.'));
  }
  out.querySelector<HTMLElement>('[tabindex="-1"]')?.focus({ preventScroll: true });
}

const out = document.querySelector<HTMLElement>('#report');
const form = document.querySelector<HTMLFormElement>('[data-checker]');
const input = form?.querySelector<HTMLInputElement>('input[name="url"]');
const empty = document.querySelector<HTMLElement>('#empty');

if (out && form && input) {
  const start = (target: string) => {
    if (empty) empty.hidden = true;
    input.value = target;
    void run(target, out);
  };
  const initial = new URLSearchParams(location.search).get('url');
  if (initial) start(initial);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const target = input.value.trim();
    if (!target) return;
    history.pushState(null, '', `/check?url=${encodeURIComponent(target)}`);
    start(target);
  });
  addEventListener('popstate', () => {
    const target = new URLSearchParams(location.search).get('url');
    if (target) start(target);
    else {
      out.replaceChildren();
      if (empty) empty.hidden = false;
    }
  });
}
