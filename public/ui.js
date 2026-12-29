const $ = (id) => document.getElementById(id);
const POLL_MS = 1_000;
const MIN_LINE = 0.05;
const SVG = 'http://www.w3.org/2000/svg';

let state = null;
/** Last rendered state as text; null forces a redraw. */
let rendered = null;
let shownAt = null;
/** Line being drawn: [start, end]. */
let draft = null;

async function api(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function describe() {
  const { running, checking, hasResult, needsSetup, error, updatedAt, row, status } = state;
  if (needsSetup)
    return ['Add a camera', 'Sign in to your Xiaomi account in the Xiaomi section, come back here and press Check'];
  if (error) {
    const next = checking ? 'Still trying…' : running ? 'Trying again soon.' : 'Press Check to try again.';
    return ['Error', `${error}. Check the camera’s power and Wi-Fi. ${next}`];
  }
  if (checking && !hasResult) return ['Checking…', 'Connecting to the camera for a moment'];
  if (!running && !hasResult) {
    return ['Stopped', 'Start keeps watching, Check looks once'];
  }
  if (!updatedAt) return ['Connecting…', 'Waiting for the camera'];
  if (!row) return ['Unknown', 'No row of cars found. Turn the camera or drag a line along the parking spaces'];
  return {
    free: ['Free', 'There is room for a car'],
    occupied: ['Occupied', 'No room for a car'],
    unknown: checking
      ? ['Checking…', 'Confirming the change']
      : ['Unknown', 'No cars recognised in the row. Give the camera a clear view of them'],
  }[status];
}

function shape(tag, className, attributes) {
  const element = document.createElementNS(SVG, tag);
  element.setAttribute('class', className);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

const segment = (className, a, b) => shape('line', className, { x1: a.x, y1: a.y, x2: b.x, y2: b.y });

function drawMarks() {
  const shapes = state.cars.map((c) =>
    shape('rect', 'car', { x: c.x0, y: c.y0, width: c.x1 - c.x0, height: c.y1 - c.y0 }),
  );
  if (draft) {
    shapes.push(segment('line', ...draft));
  } else if (state.row) {
    const {
      line: [from, to],
      extent,
    } = state.row;
    const at = (t) => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });
    shapes.push(segment('line', ...extent.map(at)));
    if (state.status === 'free' && !state.error) {
      for (const [start, end] of state.freeGaps) shapes.push(segment('gap', at(start), at(end)));
    }
  }
  $('marks').replaceChildren(...shapes);
}

/** Unchanged text is left alone so that screen readers do not repeat it. */
function setText(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text;
}

function render() {
  const [title, detail] = describe();
  setText('title', title);
  setText('detail', detail);
  $('status').dataset.status = state.error ? 'error' : state.status;
  $('empty').textContent =
    state.running || state.checking ? 'Waiting for the camera…' : 'The camera view will appear here';
  $('setup').hidden = !state.needsSetup;
  $('toggle').disabled = false;
  $('check').disabled = state.checking;
  $('check').textContent = state.checking ? 'Checking…' : 'Check';
  $('toggle').textContent = state.running ? 'Stop' : 'Start';
  $('toggle').classList.toggle('running', state.running);
  if (state.updatedAt && state.updatedAt !== shownAt) {
    shownAt = state.updatedAt;
    $('frame').src = `/api/frame?t=${state.updatedAt}`;
  }
  drawMarks();
}

async function update(request) {
  try {
    state = await request;
    const text = JSON.stringify(state);
    if (text !== rendered) render();
    rendered = text;
  } catch (error) {
    rendered = null;
    const closed = error instanceof TypeError; // fetch could not reach the server
    setText('title', closed ? 'The app is closed' : 'Error');
    setText('detail', closed ? 'Open the app again' : error.message);
    $('toggle').disabled = $('check').disabled = closed;
  }
}

$('frame').addEventListener('load', ({ target }) => {
  $('stage').style.setProperty('--ratio', `${target.naturalWidth} / ${target.naturalHeight}`);
  $('stage').style.setProperty('--ratio-number', target.naturalWidth / target.naturalHeight);
  $('stage').hidden = false;
  $('empty').hidden = true;
});

$('toggle').addEventListener('click', () => update(api('POST', state.running ? '/api/stop' : '/api/start')));
$('setup').addEventListener('click', () => update(api('POST', '/api/setup')));
$('check').addEventListener('click', () => update(api('POST', '/api/check')));

function pointAt(event) {
  const box = $('stage').getBoundingClientRect();
  const clamp = (n) => Math.min(1, Math.max(0, n));
  return { x: clamp((event.clientX - box.left) / box.width), y: clamp((event.clientY - box.top) / box.height) };
}

$('stage').addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  $('stage').setPointerCapture(event.pointerId);
  draft = [pointAt(event), pointAt(event)];
});
$('stage').addEventListener('pointermove', (event) => {
  if (!draft) return;
  draft[1] = pointAt(event);
  drawMarks();
});
$('stage').addEventListener('pointerup', async () => {
  if (!draft) return;
  const line = draft;
  if (Math.hypot(line[1].x - line[0].x, line[1].y - line[0].y) >= MIN_LINE) {
    await update(api('PUT', '/api/line', line)); // an accidental click does not change the line
  }
  draft = null;
  drawMarks();
});
$('stage').addEventListener('pointercancel', () => {
  draft = null;
  drawMarks();
});

async function poll() {
  await update(api('GET', '/api/state'));
  setTimeout(poll, POLL_MS);
}
poll();
