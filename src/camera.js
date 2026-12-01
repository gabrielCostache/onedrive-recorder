// Draws the webcam with the chosen shape and background. Segmentation runs on this PC; no frame leaves it.
// Shared by the floating bubble and by the recorder (window and camera-only recordings).
const MASK = 256; // the model's own resolution; larger input only makes a larger mask to process
let segmenterPromise;
function loadSegmenter() {
  segmenterPromise ||= import('./vendor/vision_bundle.mjs').then(({ ImageSegmenter }) => {
    const url = name => new URL(name, location.href).href;
    const create = async delegate => {
      const segmenter = await ImageSegmenter.createFromOptions(
        { wasmLoaderPath: url('vendor/wasm/vision_wasm_internal.js'), wasmBinaryPath: url('vendor/wasm/vision_wasm_internal.wasm') },
        { baseOptions: { modelAssetPath: url('models/selfie_segmenter.tflite'), delegate }, runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false });
      segmenter.segmentForVideo(new ImageData(MASK, MASK), performance.now(), result => result.confidenceMasks[0].getAsFloat32Array()); // fail here, not mid-recording
      return segmenter;
    };
    return create('GPU').catch(() => create('CPU'));
  });
  segmenterPromise.catch(() => { segmenterPromise = undefined; });
  return segmenterPromise;
}
class CameraView {
  constructor(stream, onError = () => {}) {
    this.onError = onError;
    this.video = document.createElement('video'); this.video.muted = true; this.video.srcObject = stream;
    this.person = document.createElement('canvas'); this.mask = document.createElement('canvas');
    this.small = document.createElement('canvas'); this.small.width = this.small.height = MASK;
    this.style = { shape: 'circle', background: 'normal' };
  }
  play() { return this.video.play(); }
  stop() { this.stopped = true; this.video.srcObject = null; }
  setStyle(style) {
    this.style = style;
    if (style.background === 'normal' || this.segmenter) return Promise.resolve();
    return loadSegmenter().then(value => { this.segmenter = value; }, () => this.onError('Efectul de fundal nu a putut porni. Camera rămâne ascunsă cât timp efectul este activ.'));
  }
  updateMask() {
    if (this.lastTime === this.video.currentTime) return;
    this.lastTime = this.video.currentTime;
    this.small.getContext('2d').drawImage(this.video, 0, 0, MASK, MASK);
    this.segmenter.segmentForVideo(this.small, performance.now(), result => {
      const source = result.confidenceMasks?.[0];
      if (!source) return;
      const { width, height } = source, values = source.getAsFloat32Array();
      if (this.previous?.length !== values.length) { this.previous = Float32Array.from(values); this.mask.width = width; this.mask.height = height; this.pixels = new ImageData(width, height); }
      for (let i = 0; i < values.length; i++) {
        const value = this.previous[i] = this.previous[i] * .35 + values[i] * .65; // steadier edges
        const t = Math.min(1, Math.max(0, (value - .35) / .4));
        this.pixels.data[i * 4 + 3] = t * t * (3 - 2 * t) * 255;
      }
      this.mask.getContext('2d').putImageData(this.pixels, 0, 0);
      this.hasMask = true;
    });
  }
  // Fills x,y,w,h. Until a requested background effect is ready nothing is drawn, so the room is never exposed.
  draw(context, x, y, w, h, mirror = true) {
    const { video, style } = this;
    if (this.stopped || !video.videoWidth || w < 1 || h < 1) return;
    const effect = style.background !== 'normal';
    if (effect) {
      if (!this.segmenter) return;
      try { this.updateMask(); } catch { this.hasMask = false; }
      if (!this.hasMask) return;
    }
    const scale = Math.max(w / video.videoWidth, h / video.videoHeight);
    const cw = w / scale, ch = h / scale, cx = (video.videoWidth - cw) / 2, cy = (video.videoHeight - ch) / 2;
    context.save();
    context.beginPath();
    if (style.shape === 'circle') context.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    else context.roundRect(x, y, w, h, style.shape === 'square' ? Math.min(w, h) * .09 : 0);
    context.clip();
    if (mirror) { context.translate(2 * x + w, 0); context.scale(-1, 1); }
    if (!effect) context.drawImage(video, cx, cy, cw, ch, x, y, w, h);
    else {
      if (style.background === 'blur') { context.filter = `blur(${Math.max(4, h * .035)}px)`; context.drawImage(video, cx, cy, cw, ch, x - w * .05, y - h * .05, w * 1.1, h * 1.1); context.filter = 'none'; }
      const width = Math.round(w), height = Math.round(h), person = this.person;
      if (person.width !== width || person.height !== height) { person.width = width; person.height = height; }
      const p = person.getContext('2d'), mx = this.mask.width / video.videoWidth, my = this.mask.height / video.videoHeight;
      p.globalCompositeOperation = 'copy'; p.drawImage(video, cx, cy, cw, ch, 0, 0, width, height);
      p.globalCompositeOperation = 'destination-in'; p.imageSmoothingQuality = 'high';
      p.drawImage(this.mask, cx * mx, cy * my, cw * mx, ch * my, 0, 0, width, height);
      context.drawImage(person, x, y, w, h);
    }
    context.restore();
  }
}
