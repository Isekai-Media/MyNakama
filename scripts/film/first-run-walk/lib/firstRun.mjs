// One walk of the first run in a headless page, from the logo to the app, as a user would click it: a picture of every
// screen, then the checks read back from the daemon and the app. The desktop walk saves the first CLI found as the brain
// (never signed into, prompted or started); the streamer walk continues without one. No voice
// download (it answers "No, text only"), "Later" at the meet (nothing is woken), and no web call (every request off
// 127.0.0.1 is refused).
import { join } from 'node:path';
import { brainToPick, expectedPersonaSteps } from './summary.mjs';

const NAMES = { desktop: 'Walker Desk', streamer: 'Walker Stream' };
export const PERSONA_NAME = 'Walk Pal';
/** The personality the walk writes in the persona's General step (our own words, no existing character). */
const PERSONA_PERSONALITY = 'Dry and witty. Teases the streamer gently, never cruel. Keeps its answers short.';
const STEP_MS = 30_000;
const SETUP_TITLES = [['setup-stage', 'Where will it stand?'], ['setup-obs', 'Put it in OBS'], ['setup-chat', 'Connect your chat']];
const STREAMER_TOPIC_SENTENCES = [
  'The link OBS shows your companion from, its stage and its frame rate.',
  'Whether Nakama can see OBS, and how your companion behaves in each scene.',
  'Connect the chat and alerts your companion can follow.',
];
const VOICE_REASON = 'The mic needs the voice engine. Install voice engine to talk with your companion.';

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

/** Walk the first run as `who` against the panel at `origin` (daemon at `daemonUrl`). Returns the walk's raw record. */
export async function walkFirstRun({ browser, who, origin, daemonUrl, shots }) {
  const screens = [];
  const pictures = [];
  const checks = [];
  const pageErrors = [];
  const notes = {};
  const check = (name, ok, why) => checks.push({ name, ok: !!ok, ...(ok ? {} : { why }) });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'no-preference' });
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url());
    return hostname === '127.0.0.1' || hostname === 'localhost' ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e?.message ?? e).slice(0, 300)));
  page.setDefaultTimeout(STEP_MS);
  const shot = async (name) => {
    const file = join(shots, `${who}-${String(pictures.length + 1).padStart(2, '0')}-${name}.png`);
    // After a load the start-up logo (index.html's #nakama-boot) fades over the app and removes itself: the picture
    // waits for it, and finite fades are finished so a screen is never caught half-in.
    await page.locator('#nakama-boot').waitFor({ state: 'detached' }).catch(() => undefined);
    await page.screenshot({ path: file, animations: 'disabled' });
    pictures.push(file);
  };
  const reached = async (name, waitFor) => {
    await waitFor();
    screens.push(name);
    await shot(name);
  };
  const step = (id) => page.locator(`[data-first-run-step="${id}"]`);
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });

  try {
    await page.goto(`${origin}/`);
    await reached('intro', () => page.locator('[data-first-run] [role="img"][aria-label="Nakama"]').waitFor());

    // What should I call you?
    await reached('name', () => step('name').waitFor());
    await step('name').locator('input').first().fill(NAMES[who]);
    await button('Continue', step('name')).click();

    // Do you stream?
    await reached('streamer', () => step('streamer').waitFor());
    await step('streamer').locator(`[data-streamer="${who === 'streamer' ? 'yes' : 'no'}"]`).click();
    await button('Continue', step('streamer')).click();

    if (who === 'streamer') {
      for (const [name, title] of SETUP_TITLES) {
        await reached(name, () => page.getByRole('heading', { name: title, exact: true }).waitFor());
        if (name === 'setup-stage') {
          // The stage preview is the overlay page in a frame: it must load, not the daemon's 404 body.
          const bodies = await Promise.all(page.frames().filter((f) => f !== page.mainFrame()).map((f) => f.waitForLoadState('load').then(() => f.evaluate(() => document.body?.innerText ?? '')).catch(() => '')));
          const broken = bodies.find((t) => /overlay file unavailable/.test(t));
          check('stage preview loads', bodies.length > 0 && !broken, broken ? 'the frame shows "overlay file unavailable"' : 'no preview frame');
        }
        await button('Skip for now').click();
      }
      check('streamer setup steps offered', true);
    }

    // The brain: the desktop walk picks the first CLI found (saved as the Settings brain, never signed into or
    // prompted), so the persona walk below must leave its Agent step out; the streamer walk continues without one.
    await reached('brain', async () => {
      await step('brain').waitFor();
      await button('Continue without a brain', step('brain')).waitFor();
    });
    notes.brainsFound = await step('brain').locator('[data-cli]').evaluateAll((els) => els.map((e) => e.getAttribute('data-cli')));
    notes.brainPicked = brainToPick(who, notes.brainsFound);
    if (notes.brainPicked) {
      await step('brain').locator(`[data-cli="${notes.brainPicked}"]`).click();
      await button('Next', step('brain')).click();
    } else {
      await button('Continue without a brain', step('brain')).click();
    }

    // The voice: "not now", which is "No, text only" (the scratch voice library is empty, as on a new PC).
    await step('voice').waitFor();
    const notNow = button('No, text only', step('voice'));
    const offered = await notNow.waitFor().then(() => true, () => false);
    await reached('voice', async () => { if (offered) await page.waitForFunction((el) => !el.disabled, await notNow.elementHandle()); });
    check('voice offered and answered not now', offered, 'the voice step did not offer "No, text only"');
    if (offered) await notNow.click();
    else await button('Continue', step('voice')).click();

    // The companion: the first one installed (its tile, the radio; the art inside it names the companion too).
    const tiles = step('companion').locator('[role="radio"][data-companion]');
    await reached('companion', async () => {
      await step('companion').waitFor();
      await tiles.first().waitFor().catch(() => undefined);
    });
    const companion = await tiles.first().getAttribute('data-companion').catch(() => null);
    if (companion) await tiles.first().click();
    else await button('Continue', step('companion')).click();
    notes.companion = companion;

    // The persona: the Personas page's own walk-through, named, then Next to Confirm.
    await step('persona').waitFor();
    const nameField = step('persona').locator('input').first();
    await nameField.waitFor();
    await nameField.fill(PERSONA_NAME);
    // The kit's field wraps its hint in the label: the box's name is the label with the hint run on ("PersonalityHow it talks…").
    await step('persona').getByLabel(/^Personality/).fill(PERSONA_PERSONALITY);
    await reached('persona', async () => {});
    notes.personaSteps = await step('persona').locator('ol[aria-label="New persona steps"] > li span.truncate').allTextContents();
    const wantSteps = expectedPersonaSteps({ brainChosen: !!notes.brainPicked });
    check(notes.brainPicked ? 'brain asked once: the persona walk leaves Agent out' : 'no brain chosen: the persona walk keeps Agent',
      JSON.stringify(notes.personaSteps) === JSON.stringify(wantSteps), `steps ${notes.personaSteps.join(' > ')}, wanted ${wantSteps.join(' > ')}`);
    const confirm = button('Confirm and create', step('persona'));
    for (let i = 0; i < 10 && !(await confirm.isVisible()); i += 1) await button('Next', step('persona')).click();
    await shot('persona-confirm');
    await confirm.click();

    // Meet <name> now? Later: nothing is woken.
    await reached('meet', () => step('meet').waitFor());
    const meetTitle = await step('meet').getByRole('heading').first().textContent();
    check('meet names the persona', meetTitle?.includes(PERSONA_NAME), `the title read "${meetTitle}"`);
    await button('Later', step('meet')).click();

    // The app.
    await reached('app', async () => {
      await page.locator('[data-first-run]').waitFor({ state: 'detached' });
      await page.locator('nav[data-kit="nav-rail"]').waitFor();
    });
    check('app entered at the Overview', new URL(page.url()).pathname === '/', `landed on ${page.url()}`);
  } catch (e) {
    notes.stoppedAt = `${screens.at(-1) ?? 'start'}: ${String(e?.message ?? e).split('\n')[0]}`;
    await shot('stopped').catch(() => undefined);
  }

  if (screens.includes('app')) await appChecks({ page, who, origin, check, shot });
  await daemonChecks({ daemonUrl, who, notes, check });
  await context.close();
  return { who, screens, checks, pictures, pageErrors, notes };
}

/** In the app: the profile's surfaces and the voice engine's install path. */
async function appChecks({ page, who, origin, check, shot }) {
  const navStreamer = page.locator('nav[data-kit="nav-rail"] button[aria-label="Streamer"]');
  try {
    await page.goto(`${origin}/settings/streamer`);
    await page.locator('nav[data-kit="nav-rail"]').waitFor();
    if (who === 'desktop') {
      const setUp = page.getByRole('button', { name: 'Set up streamer mode', exact: true });
      const shown = await setUp.waitFor().then(() => true, () => false);
      const topics = await Promise.all(STREAMER_TOPIC_SENTENCES.map((s) => page.getByText(s, { exact: true }).count()));
      await shot('settings-streamer');
      check('Streamer tab shows only "Set up streamer mode"', shown && topics.every((n) => n === 0),
        shown ? `streamer topics shown: ${topics.join(',')}` : 'no "Set up streamer mode" button');
      check('no streamer section in the menu', (await navStreamer.count()) === 0, 'the menu shows Streamer');
    } else {
      const seen = await Promise.all(STREAMER_TOPIC_SENTENCES.map((s) => page.getByText(s, { exact: true }).waitFor().then(() => true, () => false)));
      await shot('settings-streamer');
      check('Streamer tab shows its topics (Overlay, OBS, Chat)', seen.every(Boolean), `topics seen: ${seen.join(',')}`);
      check('streamer section in the menu', (await navStreamer.count()) === 1, 'the menu has no Streamer');
    }
  } catch (e) {
    check('Settings › Streamer read', false, String(e?.message ?? e).split('\n')[0]);
  }
  try {
    await page.goto(`${origin}/personas`);
    const notice = page.locator('[data-mic-install-notice]');
    await notice.waitFor();
    const reason = (await notice.textContent()) ?? '';
    const link = notice.locator('[data-install-voice] a');
    const label = (await link.textContent())?.trim();
    await shot('install-voice-notice');
    await link.click();
    await page.waitForURL((u) => u.pathname === '/settings' && u.searchParams.get('topic') === 'voice');
    const lost = await page.getByText('Nothing lives at this address').count();
    await shot('install-voice-target');
    check('"Install voice engine" shows its reason and its link lands on Settings › Voice',
      reason.includes(VOICE_REASON) && label === 'Install voice engine' && lost === 0,
      `reason ${reason.includes(VOICE_REASON)}, label "${label}", not found page ${lost}`);
  } catch (e) {
    check('"Install voice engine" shows its reason and its link lands on Settings › Voice', false, String(e?.message ?? e).split('\n')[0]);
  }
}

/** Read back from the daemon: the name, the profile, the companion, the persona, the finish, and no CLI started. */
async function daemonChecks({ daemonUrl, who, notes, check }) {
  const read = async (name, path, test) => {
    try { const [ok, why] = test(await getJson(`${daemonUrl}${path}`)); check(name, ok, why); } catch (e) { check(name, false, String(e?.message ?? e)); }
  };
  await read('name asked and stored', '/api/settings', (j) => {
    const stored = j?.settings?.userName ?? j?.userName;
    return [stored === NAMES[who], `stored "${stored}"`];
  });
  // The answer is a fact: a streamer is set up, a desktop user is not; the derived profile reads desktop
  // for both until a stream goes live, so it is not what this checks.
  await read('streamer answer stored', '/api/profile', (j) => [j?.facts?.streamerSetUp === (who === 'streamer'), `streamerSetUp ${j?.facts?.streamerSetUp}`]);
  await read('companion chosen', '/api/species', (j) => [!!notes.companion && j?.chosen === notes.companion, `picked ${notes.companion}, stored ${j?.chosen}`]);
  await read('persona built', '/api/personas', (j) => {
    const list = Array.isArray(j) ? j : j?.personas ?? [];
    const made = list.find((p) => p.name === PERSONA_NAME);
    return [!!made && made.enabled === false, made ? `enabled ${made.enabled}` : `no "${PERSONA_NAME}" among ${list.length}`];
  });
  // The personality went into the persona's notes (its start-up brief), and the persona's own brain is unset, so a
  // brain chosen in the first run is the one it runs on.
  try {
    const list = await getJson(`${daemonUrl}/api/personas`);
    const made = (Array.isArray(list) ? list : list?.personas ?? []).find((p) => p.name === PERSONA_NAME);
    const md = made ? await getJson(`${daemonUrl}/api/personas/${encodeURIComponent(made.id)}/claudemd`) : null;
    check('personality written into the persona notes', !!md?.content?.includes(PERSONA_PERSONALITY), md ? `notes ${md.content.length} chars` : 'no persona');
    if (notes.brainPicked) {
      const cli = await getJson(`${daemonUrl}/api/cli/companion`);
      check('the persona runs on the brain the first run chose', cli?.choice?.cli === notes.brainPicked && made && !made.brain,
        `saved ${cli?.choice?.cli}, persona brain ${JSON.stringify(made?.brain)}`);
    }
  } catch (e) {
    check('personality written into the persona notes', false, String(e?.message ?? e));
  }
  await read('first run finished', '/api/onboarding', (j) => [!!j?.completedAt, `completedAt ${j?.completedAt}`]);
  await read('no CLI started', '/api/health', (j) => [j?.personas?.running === 0, `running ${j?.personas?.running}`]);
}
