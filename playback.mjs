// Authentic 50 Hz PAL field pacing with backlog clamping so tab stalls or
// compositor pauses never fast-forward timed dialogue or cutscenes.
export class FrameClock {
  constructor() { this.reset(); }
  reset() { this.last = null; }
  advance(now) {
    if (this.last === null) { this.last = now; return 0; }
    const elapsed = Math.max(0, now - this.last);
    const frames = Math.min(3, Math.floor(elapsed / 20));
    this.last = elapsed > 60 ? now - (elapsed % 20) : this.last + frames * 20;
    return frames;
  }
}

// 48 kHz stereo S16LE Paula P60 + CHIPMOD audio queue with bounded reserve.
export class SoundQueue {
  constructor(context) {
    this.context = context;
    this.nodes = new Set();
    this.next = 0;
    this.started = false;
    this.muted = false;
  }
  reset() {
    for (const node of this.nodes) {
      node.onended = null;
      try { node.stop(); } catch {}
      node.disconnect();
    }
    this.nodes.clear();
    this.next = 0;
    this.started = false;
  }
  mute(value) {
    this.muted = Boolean(value);
    if (this.muted) this.reset();
  }
  pushInt16(interleaved, frames) {
    const context = this.context;
    if (this.muted || !frames || context.state !== 'running') {
      if (this.muted) this.reset();
      return;
    }
    const now = context.currentTime;
    if (this.next - now > 0.25) this.reset();
    if (!this.started || this.next < now + 0.005) {
      this.next = now + 0.06;
      this.started = true;
    }
    const buffer = context.createBuffer(2, frames, 48000);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    for (let i = 0; i < frames; i++) {
      left[i] = interleaved[i * 2] / 32768.0;
      right[i] = interleaved[i * 2 + 1] / 32768.0;
    }
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(context.destination);
    this.nodes.add(node);
    node.onended = () => {
      this.nodes.delete(node);
      node.disconnect();
    };
    node.start(this.next);
    this.next += buffer.duration;
  }
}
