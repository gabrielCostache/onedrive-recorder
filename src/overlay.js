const $ = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const mode = query.get('mode');
if (['bubble', 'controls', 'countdown', 'highlight'].includes(mode)) $(mode).hidden = false;

if (mode === 'bubble') {
  const device = query.get('device'), bubble = $('bubble'), canvas = $('camera');
  let style = { shape: query.get('shape'), background: query.get('background') }, view;
  const next = (list, value) => list[(list.indexOf(value) + 1) % list.length];
  function apply(value) {
    style = value;
    $('shape').textContent = { circle: '◯', square: '□', free: '▭' }[style.shape];
    view?.setStyle(style);
  }
  $('shape').onclick = () => overlay.option({ shape: next(['circle', 'square', 'free'], style.shape) });
  $('background').onclick = () => overlay.option({ background: next(['normal', 'blur', 'removed'], style.background) });
  $('close').onclick = () => overlay.close();
  overlay.onState(apply);
  // Dragged by hand: a native drag region would swallow the hover that reveals the buttons.
  let gesture = '';
  bubble.onpointerdown = event => {
    if (event.button || event.target.closest('button')) return;
    gesture = event.target === $('resize') ? 'resize' : 'move';
    bubble.setPointerCapture(event.pointerId); overlay.drag('start-' + gesture);
  };
  bubble.onpointermove = () => { if (gesture) overlay.drag(gesture); };
  bubble.onpointerup = bubble.onpointercancel = () => { if (gesture) { gesture = ''; overlay.drag('end'); } };
  bubble.onwheel = event => overlay.drag(event.deltaY < 0 ? 'grow' : 'shrink');
  navigator.mediaDevices.getUserMedia({ video: { deviceId: device ? { exact: device } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false })
    .then(async stream => {
      stream.getVideoTracks()[0].onended = () => overlay.error('Camera s-a deconectat.');
      view = new CameraView(stream, text => overlay.warn(text));
      apply(style);
      await view.play();
      const context = canvas.getContext('2d');
      setInterval(() => {
        const width = Math.round(innerWidth * devicePixelRatio), height = Math.round(innerHeight * devicePixelRatio);
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
        context.clearRect(0, 0, width, height);
        // Windows passes clicks through fully transparent pixels; this keeps the frame draggable.
        context.fillStyle = 'rgba(0,0,0,.004)'; context.fillRect(0, 0, width, height);
        view.draw(context, 0, 0, width, height);
      }, 1000 / 30);
    })
    .catch(error => overlay.error(['NotFoundError', 'OverconstrainedError'].includes(error.name) ? 'Nu am găsit camera. Conecteaz-o și încearcă din nou.'
      : error.name === 'NotReadableError' ? 'Camera este folosită de altă aplicație.' : 'Camera nu poate fi pornită. Verifică permisiunea pentru cameră în setările sistemului.'));
} else if (mode === 'controls') {
  $('tools').hidden = query.get('tools') !== '1';
  for (const id of ['stop', 'pause']) $(id).onclick = () => overlay.action(id);
  document.querySelectorAll('[data-tool]').forEach(button => button.onclick = () => overlay.tool(button.dataset.tool));
  $('clear').onclick = () => overlay.tool('');
  // These two throw footage away, so they need a second click.
  for (const id of ['restart', 'discard']) {
    const button = $(id), label = button.textContent;
    let timer;
    button.onclick = () => {
      clearTimeout(timer);
      if (button.classList.contains('confirming')) { button.disabled = true; overlay.action(id); return; }
      button.classList.add('confirming'); button.textContent = 'Sigur?';
      timer = setTimeout(() => { button.classList.remove('confirming'); button.textContent = label; }, 2500);
    };
  }
  overlay.onState(state => {
    if (state.time !== undefined) {
      $('timer').textContent = state.time; $('pause').textContent = state.paused ? 'Continuă' : 'Pauză';
      $('controls').classList.toggle('paused', state.paused);
    }
    if (state.tool !== undefined) document.querySelectorAll('[data-tool]').forEach(button => button.classList.toggle('active', button.dataset.tool === state.tool));
  });
} else if (mode === 'countdown') {
  const label = document.querySelector('#countdown span');
  let left = 3;
  const tick = setInterval(() => { if (--left < 1) clearInterval(tick); else label.textContent = left; }, 1000);
} else if (mode === 'highlight') {
  const canvas = $('highlight'), context = canvas.getContext('2d');
  let tool = '', cursor = null, boxes = [], strokes = [], current = null, start = null;
  function draw() {
    canvas.width = innerWidth * devicePixelRatio; canvas.height = innerHeight * devicePixelRatio;
    context.scale(devicePixelRatio, devicePixelRatio);
    const spot = tool === 'spot' && cursor, areas = start && current ? [...boxes, current] : boxes;
    if (spot || areas.length) {
      context.fillStyle = 'rgba(8,14,10,.62)'; context.fillRect(0, 0, innerWidth, innerHeight);
      context.globalCompositeOperation = 'destination-out';
      if (spot) {
        const glow = context.createRadialGradient(cursor.x, cursor.y, 105, cursor.x, cursor.y, 150);
        glow.addColorStop(0, '#000'); glow.addColorStop(1, 'transparent');
        context.fillStyle = glow; context.beginPath(); context.arc(cursor.x, cursor.y, 150, 0, Math.PI * 2); context.fill();
      }
      context.fillStyle = '#000';
      for (const box of areas) { context.beginPath(); context.roundRect(box.x, box.y, box.w, box.h, 8); context.fill(); }
      context.globalCompositeOperation = 'source-over';
      context.strokeStyle = '#ffd84d'; context.lineWidth = 3;
      for (const box of areas) { context.beginPath(); context.roundRect(box.x, box.y, box.w, box.h, 8); context.stroke(); }
    }
    context.strokeStyle = 'rgba(255,214,64,.5)'; context.lineWidth = 18; context.lineCap = context.lineJoin = 'round';
    for (const stroke of strokes) { context.beginPath(); stroke.forEach((p, i) => i ? context.lineTo(p.x, p.y) : context.moveTo(p.x, p.y)); context.stroke(); }
    if (tool === 'halo' && cursor) { context.fillStyle = 'rgba(255,214,64,.42)'; context.beginPath(); context.arc(cursor.x, cursor.y, 30, 0, Math.PI * 2); context.fill(); }
    if (['box', 'pen'].includes(tool)) { context.fillStyle = 'rgba(0,0,0,.004)'; context.fillRect(0, 0, innerWidth, innerHeight); } // receives the mouse
  }
  canvas.onpointerdown = event => {
    if (event.button) return;
    canvas.setPointerCapture(event.pointerId); start = { x: event.clientX, y: event.clientY };
    if (tool === 'pen') strokes.push([start, { ...start }]);
  };
  canvas.onpointermove = event => {
    if (!start) return;
    if (tool === 'pen') strokes.at(-1).push({ x: event.clientX, y: event.clientY });
    else current = { x: Math.min(start.x, event.clientX), y: Math.min(start.y, event.clientY), w: Math.abs(event.clientX - start.x), h: Math.abs(event.clientY - start.y) };
    draw();
  };
  canvas.onpointerup = canvas.onpointercancel = () => { if (current?.w > 8 && current.h > 8) boxes.push(current); start = current = null; draw(); };
  overlay.onState(state => {
    if (state.cursor !== undefined) cursor = state.cursor;
    if (state.tool !== undefined) { tool = state.tool; start = current = null; canvas.classList.toggle('drawing', ['box', 'pen'].includes(tool)); }
    if (state.clear) { boxes = []; strokes = []; }
    draw();
  });
  draw();
}
