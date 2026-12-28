/**
 * "Play the years" on movie and show pages (CastYears.astro): runs from the
 * release to today along the chart, counting who was still alive and greying
 * out faces, with a pause at each death. The slider and chart jump to a year.
 * With reduced motion nothing plays: the button opens the slider at today.
 */
interface Death {
  id: number;
  name: string;
  character: string;
  age: number | null;
  /** Written date, e.g. "Apr 15, 1975". */
  on: string;
  /** Position along the chart, 0–100. */
  at: number;
}

const RUN_MS = 20_000;
/** Longest pause at a death; shorter when there are many, so the pauses never add more than RUN_MS. */
const HOLD_MS = 700;

for (const root of document.querySelectorAll<HTMLElement>('[data-years]')) {
  const part = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-years-${name}]`)!;
  const deaths = JSON.parse(root.dataset.deaths ?? '[]') as Death[];
  const counted = Number(root.dataset.counted);
  const start = Date.parse(`${root.dataset.released}T00:00:00Z`);
  const today = Date.now();
  const [button, stage, line, chart, range, caption] = [part('play'), part('stage'), part('line'), part('chart'), part<HTMLInputElement>('range'), part('caption')];
  const faces = [...root.querySelectorAll<HTMLElement>('[data-years-face]')];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const holdMs = Math.min(HOLD_MS, RUN_MS / Math.max(1, deaths.length));

  let at = 0;
  let playing = false;
  let hold = 0;
  let last = 0;

  const yearAt = (pos: number) => new Date(start + ((today - start) * pos) / 100).getUTCFullYear();

  function show(pos: number) {
    at = Math.min(100, Math.max(0, pos));
    const gone = deaths.filter((d) => d.at <= at);
    const latest = gone[gone.length - 1];
    line.style.left = `${at}%`;
    range.value = String(at);
    range.setAttribute('aria-valuetext', `${yearAt(at)}: ${counted - gone.length} of ${counted} still alive`);
    part('now').textContent = at >= 100 ? 'Today' : String(yearAt(at));
    part('alive').textContent = String(counted - gone.length);
    part('dead').textContent = String(gone.length);
    caption.textContent = latest
      ? `† ${latest.name}${latest.character ? ` (${latest.character})` : ''} died ${latest.on}${latest.age !== null ? `, aged ${latest.age}` : ''}.`
      : `All ${counted} are still here.`;
    for (const f of faces) f.toggleAttribute('data-gone', f.dataset.at !== undefined && Number(f.dataset.at) <= at);
  }

  function stop() {
    playing = false;
    button.textContent = still ? 'Show the years' : at >= 100 ? 'Play again' : 'Play the years';
  }

  function tick(now: number) {
    if (!playing) return;
    // A tab left in the background doesn't jump ahead when it's shown again.
    const passed = Math.min(64, now - (last || now));
    last = now;
    if (hold > 0) hold -= passed;
    else {
      const next = at + (passed / RUN_MS) * 100;
      const death = deaths.find((d) => d.at > at && d.at <= next);
      if (death) hold = holdMs;
      show(death ? death.at : next);
    }
    if (at >= 100) stop();
    else requestAnimationFrame(tick);
  }

  const open = () => {
    stage.hidden = false;
    line.hidden = false;
  };
  const jump = (pos: number) => {
    open();
    show(pos);
    stop();
  };

  button.hidden = false;
  stop();
  button.addEventListener('click', () => {
    if (still) return jump(100);
    if (playing) return stop();
    open();
    show(at >= 100 ? 0 : at);
    playing = true;
    last = 0;
    hold = 0;
    button.textContent = 'Pause';
    requestAnimationFrame(tick);
  });
  range.addEventListener('input', () => jump(Number(range.value)));
  chart.addEventListener('click', (e) => {
    const box = chart.getBoundingClientRect();
    jump(((e.clientX - box.left) / box.width) * 100);
  });
}
